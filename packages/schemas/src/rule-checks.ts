import { z } from 'zod'

/**
 * `rule_check` (docs/standards/rule-checks.md): an agent gives it resources
 * and rules, and it answers, per rule, whether the resources break it, how
 * sure Jev is, and where. It fixes nothing, decides nothing and grants
 * nothing — advisory everywhere. These are the wire shapes and the numbers
 * every caller shares: the tool, the three surfaces and their records.
 */

export const RULE_CHECK_TOOL_ID = 'rule_check'
export const RULE_CHECK_MAX_RESOURCES = 10
export const RULE_CHECK_MAX_RULES = 80
export const RULE_CHECK_RULE_MAX_CHARS = 600
/** A part of a resource, as one Jev state: leaves room for the rules under the question cap. */
export const RULE_CHECK_PART_MAX_BYTES = 16_000
export const RULE_CHECK_MAX_PARTS = 40
export const RULE_CHECK_EVIDENCE_MAX_CHARS = 400
export const RULE_CHECK_MAX_EVIDENCE = 5
/** A wrong "breaks" costs a fix the agent explains away; a wrong "keeps" costs a review. */
export const RULE_CHECK_DEFAULT_MINIMUM = 0.8
/** A platform mark a person reads past (a badge, a history row) takes the higher bar. */
export const RULE_CHECK_BADGE_MINIMUM = 0.9
/** The fifth check of one identity in a run is refused: fix and recheck, not loop. */
export const RULE_CHECK_MAX_REPEATS = 4

const Id = z.string().uuid()

export const RuleCheckResourceSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('text'),
    text: z.string().min(1).max(200_000),
    /** What to call it in the verdicts ("the draft reply"); defaults to "the text". */
    label: z.string().trim().min(1).max(120).optional(),
  }).strict(),
  z.object({ kind: z.literal('page'), pageId: Id, versionId: Id.optional() }).strict(),
  z.object({ kind: z.literal('page_diff'), pageId: Id, fromVersionId: Id, toVersionId: Id }).strict(),
  z.object({ kind: z.literal('ticket'), taskId: Id }).strict(),
  z.object({ kind: z.literal('attachment'), attachmentId: Id }).strict(),
  z.object({ kind: z.literal('spreadsheet'), pageId: Id, range: z.string().trim().min(1).max(40) }).strict(),
])
export type RuleCheckResource = z.infer<typeof RuleCheckResourceSchema>
export type RuleCheckResourceKind = RuleCheckResource['kind']

/** Where the rules come from; at least one. Each becomes rules named by its source. */
export const RuleSourceSchema = z.object({
  /** One rule per line or list item. */
  text: z.string().max(60_000).optional(),
  /** A Documents page of rules. */
  pageId: Id.optional(),
  /** The ticket's Detail list items and each checklist step's instructions. */
  ticketId: Id.optional(),
  /** The channel's policy instructions, topic and description. */
  room: z.boolean().optional(),
  /** The run's own instructions (the agent's pinned AGENTS.md). */
  agent: z.boolean().optional(),
  /** A skill's rules. */
  skillId: Id.optional(),
  /** The accepted proposal's deliverables and allowed actions. */
  outcomeJobId: Id.optional(),
}).strict().refine(
  (source) => Boolean(source.text?.trim() || source.pageId || source.ticketId || source.room || source.agent
    || source.skillId || source.outcomeJobId),
  'Name at least one source of rules.',
)
export type RuleSource = z.infer<typeof RuleSourceSchema>

export const RuleCheckInputSchema = z.object({
  resources: RuleCheckResourceSchema.array().min(1).max(RULE_CHECK_MAX_RESOURCES),
  rules: RuleSourceSchema,
  minimum: z.number().min(0.6).max(0.99).optional(),
}).strict()
export type RuleCheckInput = z.infer<typeof RuleCheckInputSchema>

export const RuleCheckVerdictSchema = z.enum(['breaks', 'keeps', 'unsure', 'unavailable'])
export type RuleCheckVerdict = z.infer<typeof RuleCheckVerdictSchema>

export const RuleCheckEvidenceSchema = z.object({
  resource: z.string(),
  where: z.string(),
  excerpt: z.string(),
  granularity: z.enum(['unit', 'part']),
}).strict()
export type RuleCheckEvidence = z.infer<typeof RuleCheckEvidenceSchema>

export const RuleCheckRuleResultSchema = z.object({
  ruleId: z.string(),
  rule: z.string(),
  source: z.string(),
  verdict: RuleCheckVerdictSchema,
  probability: z.number().min(0).max(1).nullable(),
  evidence: RuleCheckEvidenceSchema.array(),
}).strict()
export type RuleCheckRuleResult = z.infer<typeof RuleCheckRuleResultSchema>

/** The counts a surface keeps: never the text. */
export const RuleCheckCountsSchema = z.object({
  rules: z.number().int().nonnegative(),
  breaks: z.number().int().nonnegative(),
  keeps: z.number().int().nonnegative(),
  unsure: z.number().int().nonnegative(),
  unavailable: z.number().int().nonnegative(),
}).strict()
export type RuleCheckCounts = z.infer<typeof RuleCheckCountsSchema>

export const RuleCheckUnavailableReasonSchema = z.enum(['no_lane', 'no_resource', 'no_rules', 'too_large', 'timeout', 'error'])
export type RuleCheckUnavailableReason = z.infer<typeof RuleCheckUnavailableReasonSchema>

export const RuleCheckResultSchema = z.object({
  /** The hash of the resources' identities and the rules: what "the same check" means in a run. */
  checkId: z.string(),
  counts: RuleCheckCountsSchema,
  /** A resource needed more than one part, so a rule about the whole could not be judged from one. */
  partial: z.boolean(),
  rules: RuleCheckRuleResultSchema.array(),
  /** What entered the run's consumed-source sink. */
  read: z.object({ kind: z.string(), id: z.string(), label: z.string() }).array(),
  refused: z.object({ kind: z.string(), id: z.string(), reason: z.string() }).array(),
  /** Requests that reached Jev. */
  calls: z.number().int().nonnegative(),
  unavailable: RuleCheckUnavailableReasonSchema.optional(),
}).strict()
export type RuleCheckResult = z.infer<typeof RuleCheckResultSchema>

const LIST_MARKER = /^\s*(?:[-*•]|\d+[.)])\s+/

/**
 * Rules out of text, structurally — list items, numbered items, blank-line
 * paragraphs — never by meaning. A paragraph that spans lines is one rule; a
 * continuation line under a list item belongs to that item.
 */
export const splitRuleText = (text: string): string[] => {
  const rules: string[] = []
  for (const block of text.replace(/\r\n/g, '\n').split(/\n\s*\n/)) {
    const lines = block.split('\n').map((line) => line.trimEnd()).filter((line) => line.trim().length > 0)
    if (lines.length === 0) continue
    if (!lines.some((line) => LIST_MARKER.test(line))) {
      rules.push(lines.map((line) => line.trim()).join(' '))
      continue
    }
    let current: string | null = null
    for (const line of lines) {
      if (LIST_MARKER.test(line)) {
        if (current) rules.push(current)
        current = line.replace(LIST_MARKER, '').trim()
      } else if (current !== null) {
        current = `${current} ${line.trim()}`
      } else {
        rules.push(line.trim())
      }
    }
    if (current) rules.push(current)
  }
  return rules.filter((rule) => rule.length > 0)
}

/** The sentence a surface shows for counts, never text: "1 rule broken", "all 12 rules kept". */
export const ruleCheckSummary = (counts: RuleCheckCounts): 'broken' | 'kept' | 'unsure' | 'unavailable' => {
  if (counts.breaks > 0) return 'broken'
  if (counts.unsure > 0) return 'unsure'
  if (counts.keeps > 0 && counts.keeps === counts.rules) return 'kept'
  return 'unavailable'
}
