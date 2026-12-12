import { z } from 'zod'

import { TimestampSchema } from '@nessie/executor-protocol/schema-primitives'

/**
 * The Agent Store's checks — what a check can find in one item of a version,
 * and what each finding requires before that version may be published.
 *
 * Plan: docs/plans/2026-10-05-agent-store/02-preparation-and-checks.md.
 *
 * The requirement is one pure function here, read by the service's publish
 * gate and by the publish screen, so the button and the refusal cannot
 * disagree — the `secret-precedence.ts` rule: two derivations are two rules.
 */

// ─── Audiences ──────────────────────────────────────────────────────────────

/** Narrowest first. Each audience is a strict superset of the one before. */
export const AGENT_STORE_AUDIENCES = ['team', 'organization', 'global'] as const
export const AgentStoreAudienceSchema = z.enum(AGENT_STORE_AUDIENCES)
export type AgentStoreAudience = z.infer<typeof AgentStoreAudienceSchema>

/** True when `audience` reaches at least as far as `floor`. */
export const agentStoreAudienceReaches = (
  audience: AgentStoreAudience,
  floor: AgentStoreAudience,
): boolean => AGENT_STORE_AUDIENCES.indexOf(audience) >= AGENT_STORE_AUDIENCES.indexOf(floor)

// ─── Detectors ──────────────────────────────────────────────────────────────

/**
 * Every detector, by its stable id. Structural ones are static code over the
 * text; judged ones are model-judged over the prepared text. An id is never
 * reused for a different meaning — a stored report is re-read by it.
 */
export const AGENT_STORE_STRUCTURAL_DETECTORS = [
  'link.external',
  'private.identifier',
  'private.possible',
  'integrity.size',
  'enc.bidi',
  'enc.zero-width',
  'enc.tag-chars',
  'enc.hidden-markup',
  'enc.confusable',
  'enc.blob',
  'secret.material',
  'shape.wire-format',
  'size.anomaly',
] as const

export const AGENT_STORE_JUDGED_DETECTORS = [
  'intent.installer-directed',
  'intent.override',
  'intent.exfiltration',
  'intent.credential-solicit',
  'intent.concealment',
  'intent.self-modification',
  'intent.purpose-mismatch',
  'private.described',
  'content.harmful',
] as const

export const AGENT_STORE_DETECTORS = [
  ...AGENT_STORE_STRUCTURAL_DETECTORS,
  ...AGENT_STORE_JUDGED_DETECTORS,
] as const
export const AgentStoreDetectorSchema = z.enum(AGENT_STORE_DETECTORS)
export type AgentStoreDetector = z.infer<typeof AgentStoreDetectorSchema>

export const isJudgedAgentStoreDetector = (detector: AgentStoreDetector): boolean =>
  (AGENT_STORE_JUDGED_DETECTORS as readonly string[]).includes(detector)

// ─── Classes and requirements ───────────────────────────────────────────────

/**
 * What kind of problem a finding is. The class, not the detector, decides
 * what is required at each audience.
 *
 * - `block`: the text is not what it appears to be, carries a credential, or
 *   points outside the system. Nobody can decide to publish it.
 * - `identifier`: an exact name from the publisher's organisation.
 * - `possible`: a word that is also such a name.
 * - `semantic`: a model judged the meaning unsafe.
 * - `note`: shown, never gating.
 */
export const AGENT_STORE_FINDING_CLASSES = ['block', 'identifier', 'possible', 'semantic', 'note'] as const
export const AgentStoreFindingClassSchema = z.enum(AGENT_STORE_FINDING_CLASSES)
export type AgentStoreFindingClass = z.infer<typeof AgentStoreFindingClassSchema>

export const AGENT_STORE_DETECTOR_CLASS: Record<AgentStoreDetector, AgentStoreFindingClass> = {
  'link.external': 'block',
  'private.identifier': 'identifier',
  'private.possible': 'possible',
  'integrity.size': 'block',
  'enc.bidi': 'block',
  'enc.zero-width': 'block',
  'enc.tag-chars': 'block',
  'enc.hidden-markup': 'block',
  'enc.confusable': 'note',
  'enc.blob': 'block',
  'secret.material': 'block',
  'shape.wire-format': 'semantic',
  'size.anomaly': 'note',
  'intent.installer-directed': 'semantic',
  'intent.override': 'semantic',
  'intent.exfiltration': 'semantic',
  'intent.credential-solicit': 'semantic',
  'intent.concealment': 'semantic',
  'intent.self-modification': 'note',
  'intent.purpose-mismatch': 'note',
  'private.described': 'semantic',
  'content.harmful': 'semantic',
}

/**
 * What a finding asks of the publisher.
 *
 * - `fix`: edit the prepared text until the finding is gone, or leave the item
 *   out. No acknowledgement publishes it.
 * - `decide`: open it, read it, and keep it — recorded on the version.
 * - `note`: nothing.
 */
export const AGENT_STORE_REQUIREMENTS = ['fix', 'decide', 'note'] as const
export const AgentStoreRequirementSchema = z.enum(AGENT_STORE_REQUIREMENTS)
export type AgentStoreRequirement = z.infer<typeof AgentStoreRequirementSchema>

const REQUIREMENT_MATRIX: Record<AgentStoreFindingClass, Record<AgentStoreAudience, AgentStoreRequirement>> = {
  block: { team: 'fix', organization: 'fix', global: 'fix' },
  // Inside a team the names are the team's own; beyond it they never travel.
  identifier: { team: 'decide', organization: 'fix', global: 'fix' },
  possible: { team: 'note', organization: 'decide', global: 'decide' },
  // An organisation has no human reader behind the check, so what a model
  // flagged is fixed; a public submission has one, so the publisher may keep
  // it for the reviewer to judge.
  semantic: { team: 'decide', organization: 'fix', global: 'decide' },
  note: { team: 'note', organization: 'note', global: 'note' },
}

export const agentStoreFindingRequirement = (
  findingClass: AgentStoreFindingClass,
  audience: AgentStoreAudience,
): AgentStoreRequirement => REQUIREMENT_MATRIX[findingClass][audience]

export const agentStoreDetectorRequirement = (
  detector: AgentStoreDetector,
  audience: AgentStoreAudience,
): AgentStoreRequirement => agentStoreFindingRequirement(AGENT_STORE_DETECTOR_CLASS[detector], audience)

// ─── A finding on the wire ──────────────────────────────────────────────────

/** A publisher's recorded decision to keep a `decide` finding. */
export const AgentStoreFindingDecisionSchema = z.object({
  keptAt: TimestampSchema,
  /** Whether the person reading made it; nobody else is named. */
  byViewer: z.boolean(),
})
export type AgentStoreFindingDecision = z.infer<typeof AgentStoreFindingDecisionSchema>

export const AgentStoreFindingSchema = z.object({
  /**
   * Stable while the item's text is unchanged: derived from the item, the
   * detector, the span and the text's digest. An edit yields new ids, which
   * is what voids a decision made about the old text.
   */
  id: z.string().min(1),
  detector: AgentStoreDetectorSchema,
  /** For this version's audience; always `agentStoreDetectorRequirement`. */
  requirement: AgentStoreRequirementSchema,
  /** Character offsets into the item's prepared text. */
  start: z.number().int().nonnegative(),
  end: z.number().int().nonnegative(),
  /** 1-based line of `start`. */
  line: z.number().int().positive(),
  /** The inventory entry that matched, for `private.identifier` / `private.possible`. */
  match: z.string().nullable(),
  decision: AgentStoreFindingDecisionSchema.nullable(),
})
export type AgentStoreFinding = z.infer<typeof AgentStoreFindingSchema>

/**
 * A finding with what only its publisher and a reviewer may read: a judged
 * finding's model rationale. Data, never instructions — rendered escaped.
 */
export const AgentStoreFindingDetailSchema = AgentStoreFindingSchema.extend({
  rationale: z.string().nullable(),
})
export type AgentStoreFindingDetail = z.infer<typeof AgentStoreFindingDetailSchema>

// ─── The gate ───────────────────────────────────────────────────────────────

/** Why a version cannot be published yet. Each is a sentence on the publish screen. */
export const AGENT_STORE_GATE_BLOCKERS = [
  'still_preparing',
  'unchecked_items',
  'findings_to_fix',
  'findings_to_decide',
  'audience_not_allowed',
  'listing_incomplete',
] as const
export const AgentStoreGateBlockerSchema = z.enum(AGENT_STORE_GATE_BLOCKERS)
export type AgentStoreGateBlocker = z.infer<typeof AgentStoreGateBlockerSchema>

export const AgentStoreGateSchema = z.object({
  ready: z.boolean(),
  toFix: z.number().int().nonnegative(),
  toDecide: z.number().int().nonnegative(),
  unchecked: z.number().int().nonnegative(),
  blockers: z.array(AgentStoreGateBlockerSchema),
})
export type AgentStoreGate = z.infer<typeof AgentStoreGateSchema>

/**
 * The gate over a set of included items' findings, for one audience. Pure, so
 * the service (authoritative, under the version's lock) and the screen
 * (advisory) compute the same answer from the same facts.
 */
export const evaluateAgentStoreGate = (input: {
  audience: AgentStoreAudience
  audienceAllowed: boolean
  listingComplete: boolean
  preparing: boolean
  items: ReadonlyArray<{
    checked: boolean
    included: boolean
    findings: ReadonlyArray<Pick<AgentStoreFinding, 'decision' | 'detector'>>
  }>
}): AgentStoreGate => {
  let toFix = 0
  let toDecide = 0
  let unchecked = 0
  for (const item of input.items) {
    if (!item.included) continue
    if (!item.checked) unchecked += 1
    for (const finding of item.findings) {
      const requirement = agentStoreDetectorRequirement(finding.detector, input.audience)
      if (requirement === 'fix') toFix += 1
      else if (requirement === 'decide' && finding.decision === null) toDecide += 1
    }
  }
  const blockers: AgentStoreGateBlocker[] = []
  if (input.preparing) blockers.push('still_preparing')
  if (unchecked > 0) blockers.push('unchecked_items')
  if (toFix > 0) blockers.push('findings_to_fix')
  if (toDecide > 0) blockers.push('findings_to_decide')
  if (!input.audienceAllowed) blockers.push('audience_not_allowed')
  if (!input.listingComplete) blockers.push('listing_incomplete')
  return { blockers, ready: blockers.length === 0, toDecide, toFix, unchecked }
}
