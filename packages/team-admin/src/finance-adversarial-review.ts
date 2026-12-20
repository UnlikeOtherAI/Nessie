import type {
  AdversarialModelCandidate,
  AdversarialModelTier,
} from '@nessie/schemas/finance-cfo-sandbox'

export type AdversarialModelSelection = {
  primaryModel: AdversarialModelCandidate
  reviewerModel: AdversarialModelCandidate
  reviewer: AdversarialModelCandidate | null
  primaryFamily: string
  reviewerFamily: string
  crossFamily: boolean
  sameWeightTier: boolean
  reviewerAvailable: boolean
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

const CANONICAL_MODEL_FAMILY_RULES: readonly {
  family: string
  pattern: RegExp
}[] = [
  { family: 'anthropic', pattern: /^claude(?:[-_.]|$)/ },
  { family: 'openai', pattern: /^(?:gpt|o1|o3|o4|chatgpt)(?:[-_.]|$)/ },
  { family: 'google', pattern: /^gemini(?:[-_.]|$)/ },
  { family: 'xai', pattern: /^grok(?:[-_.]|$)/ },
  { family: 'meta', pattern: /^llama(?:[-_.]|$)/ },
  { family: 'mistral', pattern: /^(?:mistral|mixtral|codestral|pixtral|ministral)(?:[-_.]|$)/ },
  { family: 'deepseek', pattern: /^deepseek(?:[-_.]|$)/ },
  { family: 'qwen', pattern: /^qwen(?:[-_.]|$)/ },
]

const MODEL_ROUTING_PREFIXES: readonly string[] = [
  'us.',
  'eu.',
  'apac.',
  'ap.',
  'ca.',
  'global.',
  'anthropic.',
  'openai.',
  'google.',
  'xai.',
  'x-ai.',
  'meta.',
  'mistral.',
  'deepseek.',
  'qwen.',
  'ledger-',
  'vertex-',
  'bedrock-',
  'azure-',
  'openrouter-',
]

function normalizeSegment(value: string): string {
  const trimmed = value.trim().toLowerCase()
  const slash = trimmed.lastIndexOf('/')
  return slash >= 0 ? trimmed.slice(slash + 1) : trimmed
}

function stripRoutingPrefixes(value: string): string {
  let current = normalizeSegment(value)
  let changed = true
  while (changed) {
    changed = false
    for (const prefix of MODEL_ROUTING_PREFIXES) {
      if (current.startsWith(prefix) && current.length > prefix.length) {
        current = current.slice(prefix.length)
        changed = true
        break
      }
    }
  }
  return current
}

/**
 * Canonicalize an underlying model identifier by stripping hosting path
 * prefixes (`vertex/`, `bedrock/`, `azure/`, `openrouter/`,
 * `publishers/anthropic/models/`), regional/vendor routing prefixes (`us.`,
 * `eu.`, `anthropic.`, `ledger-`), and Bedrock/Vertex revision suffixes.
 */
export function canonicalizeModelId(model: string): string {
  return stripRoutingPrefixes(model)
    .replace(/@[\w.-]+$/, '')
    .replace(/-v\d+(?::\d+)?$/, '')
    .replace(/:\d+$/, '')
    .replace(/(\d)\.(\d)/g, '$1-$2')
}

function matchCanonicalModelFamily(canonicalModel: string): string | null {
  for (const rule of CANONICAL_MODEL_FAMILY_RULES) {
    if (rule.pattern.test(canonicalModel)) {
      return rule.family
    }
  }
  return null
}

/**
 * Map a model identifier into a canonical model family using strict canonical
 * model-name prefix/token matching. Never infers a family from hosting/routing
 * provider strings (`vertex`, `bedrock`, `azure`, `openrouter`, `ledger`,
 * `custom`, `openai-compatible`, etc.); opaque deployment aliases always
 * return `'unknown'`.
 */
export function inferModelFamily(_provider: string, model: string): string {
  const canonicalModel = canonicalizeModelId(model)
  return matchCanonicalModelFamily(canonicalModel) ?? 'unknown'
}

const isSameModel = (a: AdversarialModelCandidate, b: AdversarialModelCandidate): boolean =>
  canonicalizeModelId(a.model) === canonicalizeModelId(b.model)

const sortByClosestTier = (
  primaryTier: AdversarialModelTier,
  candidates: readonly AdversarialModelCandidate[],
): AdversarialModelCandidate[] =>
  [...candidates].sort((a, b) => {
    const distDiff = tierDistance(a.tier, primaryTier) - tierDistance(b.tier, primaryTier)
    if (distDiff !== 0) return distDiff
    return tierRank(b.tier) - tierRank(a.tier)
  })

function unavailableSelection(
  primary: AdversarialModelCandidate,
  primaryFamily: string,
  reason: string,
): AdversarialModelSelection {
  return {
    primaryModel: primary,
    reviewerModel: primary,
    reviewer: null,
    primaryFamily,
    reviewerFamily: primaryFamily,
    crossFamily: false,
    sameWeightTier: false,
    reviewerAvailable: false,
    reason,
  }
}

/**
 * Select a peer-weight adversarial reviewer model for a primary CFO model.
 * Preference order:
 * 1. Known distinct model family at the exact same weight tier.
 * 2. Known distinct model family at the closest weight tier.
 * 3. Honest unavailable result (`reviewer: null, reviewerAvailable: false`)
 *    when no known distinct-family peer candidate exists.
 */
export function selectAdversarialReviewModel(
  primary: AdversarialModelCandidate,
  available?: readonly AdversarialModelCandidate[],
): AdversarialModelSelection {
  const primaryFamily = inferModelFamily(primary.provider, primary.model)
  if (available !== undefined && available.length === 0) {
    return unavailableSelection(
      primary,
      primaryFamily,
      'No configured models were provided; independent cross-family review is unavailable.',
    )
  }
  if (primaryFamily === 'unknown') {
    return unavailableSelection(
      primary,
      primaryFamily,
      `Primary model ${primary.provider}/${primary.model} has an unknown family; `
        + 'independent cross-family review cannot be guaranteed.',
    )
  }

  const pool = available ?? DEFAULT_PEER_MODEL_CATALOGUE
  const others = pool.filter(c => !isSameModel(c, primary))
  const diffFamily = others.filter(c => {
    const candidateFamily = inferModelFamily(c.provider, c.model)
    return candidateFamily !== 'unknown' && candidateFamily !== primaryFamily
  })

  const crossExact = diffFamily.find(c => c.tier === primary.tier)
  if (crossExact) {
    const reviewerFamily = inferModelFamily(crossExact.provider, crossExact.model)
    return {
      primaryModel: primary,
      reviewerModel: crossExact,
      reviewer: crossExact,
      primaryFamily,
      reviewerFamily,
      crossFamily: true,
      sameWeightTier: true,
      reviewerAvailable: true,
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
      reviewer: crossClosest,
      primaryFamily,
      reviewerFamily,
      crossFamily: true,
      sameWeightTier: false,
      reviewerAvailable: true,
      reason: `No cross-family peer at ${primary.tier} tier; selected closest cross-family model `
        + `${crossClosest.provider}/${crossClosest.model} (${reviewerFamily}, ${crossClosest.tier} tier).`,
    }
  }

  return unavailableSelection(
    primary,
    primaryFamily,
    `No known distinct-family peer model available for ${primary.provider}/${primary.model} `
      + `(${primaryFamily}). Independent cross-family verification is NOT active.`,
  )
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
