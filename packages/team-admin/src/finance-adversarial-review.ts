import type {
  AdversarialModelCandidate,
  AdversarialModelTier,
} from '@nessie/schemas/finance-cfo-sandbox'

export type AdversarialModelSelection = {
  primaryModel: AdversarialModelCandidate
  reviewerModel: AdversarialModelCandidate
  primaryFamily: string
  reviewerFamily: string
  crossFamily: boolean
  sameWeightTier: boolean
  reason: string
}

const TIER_ORDER: readonly AdversarialModelTier[] = ['low', 'medium', 'high', 'max']

const tierRank = (tier: AdversarialModelTier): number => TIER_ORDER.indexOf(tier)

const tierDistance = (a: AdversarialModelTier, b: AdversarialModelTier): number =>
  Math.abs(tierRank(a) - tierRank(b))

/**
 * Peer-weight reference catalogue spanning anthropic, openai, google, and xai
 * across low, medium, high, and max tiers. Used only when the caller omits a
 * live `availableModels` list.
 */
export const DEFAULT_PEER_MODEL_CATALOGUE: readonly AdversarialModelCandidate[] = [
  { provider: 'anthropic', model: 'claude-opus-4-6', tier: 'max', effort: 'high' },
  { provider: 'anthropic', model: 'claude-opus-4-6', tier: 'high', effort: 'medium' },
  { provider: 'anthropic', model: 'claude-sonnet-4-6', tier: 'medium', effort: 'medium' },
  { provider: 'anthropic', model: 'claude-haiku-4-5', tier: 'low', effort: 'low' },
  { provider: 'openai', model: 'gpt-5-pro', tier: 'max', effort: 'high' },
  { provider: 'openai', model: 'gpt-5', tier: 'high', effort: 'high' },
  { provider: 'openai', model: 'gpt-5-mini', tier: 'medium', effort: 'medium' },
  { provider: 'openai', model: 'gpt-5-nano', tier: 'low', effort: 'low' },
  { provider: 'google', model: 'gemini-2.5-pro', tier: 'max', effort: 'high' },
  { provider: 'google', model: 'gemini-2.5-pro', tier: 'high', effort: 'medium' },
  { provider: 'google', model: 'gemini-2.5-flash', tier: 'medium', effort: 'medium' },
  { provider: 'google', model: 'gemini-2.5-flash-lite', tier: 'low', effort: 'low' },
  { provider: 'xai', model: 'grok-4', tier: 'max', effort: 'high' },
  { provider: 'xai', model: 'grok-4', tier: 'high', effort: 'medium' },
  { provider: 'xai', model: 'grok-3-mini', tier: 'medium', effort: 'medium' },
  { provider: 'xai', model: 'grok-3-mini-fast', tier: 'low', effort: 'low' },
]

const FAMILY_PREFIX_RULES: readonly { family: string; tokens: readonly string[] }[] = [
  { family: 'anthropic', tokens: ['anthropic', 'claude'] },
  { family: 'openai', tokens: ['openai', 'gpt-', 'o1', 'o3', 'o4', 'chatgpt'] },
  { family: 'google', tokens: ['google', 'gemini', 'vertex', 'gemma'] },
  { family: 'xai', tokens: ['xai', 'x-ai', 'grok'] },
  { family: 'deepseek', tokens: ['deepseek'] },
  { family: 'meta', tokens: ['meta', 'llama'] },
  { family: 'mistral', tokens: ['mistral', 'codestral', 'pixtral', 'mixtral'] },
]

function normalizeSegment(value: string): string {
  const trimmed = value.trim().toLowerCase()
  const slash = trimmed.lastIndexOf('/')
  return slash >= 0 ? trimmed.slice(slash + 1) : trimmed
}

/**
 * Map a provider and model identifier into a canonical model family using
 * structural prefix checks.
 */
export function inferModelFamily(provider: string, model: string): string {
  const normProvider = normalizeSegment(provider)
  const normModel = normalizeSegment(model)
  for (const rule of FAMILY_PREFIX_RULES) {
    if (rule.tokens.some(prefix => normProvider.startsWith(prefix))) {
      return rule.family
    }
  }
  for (const rule of FAMILY_PREFIX_RULES) {
    if (rule.tokens.some(prefix => normModel.startsWith(prefix))) {
      return rule.family
    }
  }
  return 'other'
}

const isSameModel = (a: AdversarialModelCandidate, b: AdversarialModelCandidate): boolean =>
  normalizeSegment(a.provider) === normalizeSegment(b.provider)
  && normalizeSegment(a.model) === normalizeSegment(b.model)

const sortByClosestTier = (
  primaryTier: AdversarialModelTier,
  candidates: readonly AdversarialModelCandidate[],
): AdversarialModelCandidate[] =>
  [...candidates].sort((a, b) => {
    const distDiff = tierDistance(a.tier, primaryTier) - tierDistance(b.tier, primaryTier)
    if (distDiff !== 0) return distDiff
    return tierRank(b.tier) - tierRank(a.tier)
  })

/**
 * Select a peer-weight adversarial reviewer model for a primary CFO model.
 * Preference order:
 * 1. Different model family at the exact same weight tier.
 * 2. Different model family at the closest weight tier.
 * 3. Same model family, different model, at the same or closest weight tier.
 * 4. Honest fallback to the primary model with an explicit explanation.
 */
export function selectAdversarialReviewModel(
  primary: AdversarialModelCandidate,
  available?: readonly AdversarialModelCandidate[],
): AdversarialModelSelection {
  const pool = available && available.length > 0 ? available : DEFAULT_PEER_MODEL_CATALOGUE
  const primaryFamily = inferModelFamily(primary.provider, primary.model)

  const others = pool.filter(c => !isSameModel(c, primary))
  const diffFamily = others.filter(c => inferModelFamily(c.provider, c.model) !== primaryFamily)

  const crossExact = diffFamily.find(c => c.tier === primary.tier)
  if (crossExact) {
    const reviewerFamily = inferModelFamily(crossExact.provider, crossExact.model)
    return {
      primaryModel: primary,
      reviewerModel: crossExact,
      primaryFamily,
      reviewerFamily,
      crossFamily: true,
      sameWeightTier: true,
      reason: `Selected cross-family peer ${crossExact.provider}/${crossExact.model} `
        + `(${reviewerFamily}) at matching ${crossExact.tier} tier against ${primaryFamily}.`,
    }
  }

  const crossClosest = sortByClosestTier(primary.tier, diffFamily)[0]
  if (crossClosest) {
    const reviewerFamily = inferModelFamily(crossClosest.provider, crossClosest.model)
    return {
      primaryModel: primary,
      reviewerModel: crossClosest,
      primaryFamily,
      reviewerFamily,
      crossFamily: true,
      sameWeightTier: false,
      reason: `No cross-family peer at ${primary.tier} tier; selected closest cross-family model `
        + `${crossClosest.provider}/${crossClosest.model} (${reviewerFamily}, ${crossClosest.tier} tier).`,
    }
  }

  const sameFamilyOther = sortByClosestTier(primary.tier, others)[0]
  if (sameFamilyOther) {
    const reviewerFamily = inferModelFamily(sameFamilyOther.provider, sameFamilyOther.model)
    const sameWeightTier = sameFamilyOther.tier === primary.tier
    return {
      primaryModel: primary,
      reviewerModel: sameFamilyOther,
      primaryFamily,
      reviewerFamily,
      crossFamily: false,
      sameWeightTier,
      reason: `No cross-family model available; fell back to distinct same-family model `
        + `${sameFamilyOther.provider}/${sameFamilyOther.model} (${sameFamilyOther.tier} tier).`,
    }
  }

  return {
    primaryModel: primary,
    reviewerModel: primary,
    primaryFamily,
    reviewerFamily: primaryFamily,
    crossFamily: false,
    sameWeightTier: true,
    reason: `No alternative model available; fell back to primary model `
      + `${primary.provider}/${primary.model}. Independent cross-family verification is NOT active.`,
  }
}

export const CFO_ADVERSARIAL_REVIEWER_PROMPT = [
  'You are an independent adversarial finance auditor reviewing work produced by a lead CFO model.',
  'Never rubber-stamp the primary model or assume its totals are correct.',
  'For every filing, tax return, payroll run, and export pack:',
  '1. Recompute VAT output, reverse-charge VAT, deductible input VAT, CIT, employer cost, '
    + 'net pay, and dividend withholding directly from raw invoice, receipt, and employee records.',
  '2. Check for duplicate invoice numbers and duplicate receipt numbers.',
  '3. Flag non-deductible entertainment receipts claiming VAT deduction (> 0%).',
  '4. Verify domestic invoice VAT rates match statutory standard, reduced, or zero rates.',
  '5. Verify statutory identifier formats and check-digit checksums (VAT, company reg, TIN).',
  '6. Report every discrepancy with exact expected vs. actual numbers, severity, and statutory basis.',
  '7. Return APPROVED only when zero critical discrepancies remain; otherwise return NEEDS_CORRECTION.',
].join('\n')
