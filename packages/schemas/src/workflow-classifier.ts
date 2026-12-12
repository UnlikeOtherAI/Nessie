import { z } from 'zod'

/**
 * The classifier step: one typed question for a decision model, whose answer
 * picks the path a workflow takes. This file is the whole contract — the
 * designer draws its ports from it, the validator checks branches against it
 * and the worker resolves an answer through it — so the three cannot disagree
 * about which outcomes exist. Nothing here names the model that answers: the
 * step is defined by the question and answer types, and the model behind it
 * can change. See docs/standards/workflow-classifier.md.
 */
export const WORKFLOW_CLASSIFY_STEP_TYPE = 'classify'

export const WORKFLOW_CLASSIFIER_KINDS = ['choice', 'yes_no', 'score'] as const
export type WorkflowClassifierKind = (typeof WORKFLOW_CLASSIFIER_KINDS)[number]

export const WORKFLOW_CLASSIFIER_LIMITS = {
  description: 1000,
  instructions: 4000,
  maxBands: 8,
  maxLevels: 10,
  maxOptions: 16,
  minLevels: 2,
  minOptions: 2,
  outcomeLabel: 64,
} as const

/** Outcome ids the step defines itself; an author's option cannot take them. */
export const WORKFLOW_CLASSIFIER_YES = 'yes'
export const WORKFLOW_CLASSIFIER_NO = 'no'
export const WORKFLOW_CLASSIFIER_UNSURE = 'unsure'

export const WORKFLOW_CLASSIFIER_DEFAULT_THRESHOLD = 50

export type WorkflowClassifierOutcome = {
  id: string
  label: string
  /** True when the outcome ends its path: the card draws no port for it. */
  stops: boolean
}

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

const labelled = (value: unknown, key: string): Array<{ id: string; label: string }> =>
  (Array.isArray(asRecord(value)[key]) ? (asRecord(value)[key] as unknown[]) : []).flatMap((entry) => {
    const record = asRecord(entry)
    if (typeof record['id'] !== 'string' || !record['id']) return []
    const label = typeof record['label'] === 'string' && record['label'].trim() ? record['label'].trim() : record['id']
    return [{ id: record['id'], label }]
  })

/**
 * Every outcome a classify step can produce, in the order its card lists them.
 * Deliberately tolerant of a half-edited config — the designer draws ports
 * while a person is still typing — so it reads structure, never validity.
 */
export const listWorkflowClassifierOutcomes = (input: unknown): WorkflowClassifierOutcome[] => {
  const config = asRecord(input)
  const stops = new Set(
    Array.isArray(config['stopOutcomes'])
      ? config['stopOutcomes'].filter((id): id is string => typeof id === 'string')
      : [],
  )
  const named =
    config['kind'] === 'yes_no'
      ? [{ id: WORKFLOW_CLASSIFIER_YES, label: 'Yes' }, { id: WORKFLOW_CLASSIFIER_NO, label: 'No' }]
      : config['kind'] === 'score'
        ? labelled(config, 'bands')
        : config['kind'] === 'choice'
          ? [
              ...labelled(config, 'options'),
              ...(typeof config['minimumConfidence'] === 'number' && config['minimumConfidence'] > 0
                ? [{ id: WORKFLOW_CLASSIFIER_UNSURE, label: 'Not sure' }]
                : []),
            ]
          : []
  return named.map((outcome) => ({ ...outcome, stops: stops.has(outcome.id) }))
}

/** The outcomes a card offers a connector for — everything that does not stop. */
export const listWorkflowClassifierPorts = (input: unknown): WorkflowClassifierOutcome[] =>
  listWorkflowClassifierOutcomes(input).filter((outcome) => !outcome.stops)

const OutcomeIdSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/)
const OutcomeLabelSchema = z.string().trim().min(1).max(WORKFLOW_CLASSIFIER_LIMITS.outcomeLabel)
const DescriptionSchema = z.string().trim().max(WORKFLOW_CLASSIFIER_LIMITS.description)

const sharedFields = {
  instructions: z.string().trim().min(1).max(WORKFLOW_CLASSIFIER_LIMITS.instructions),
  /** What the classifier reads. Absent means the run's input and the earlier steps' outputs. */
  source: z.unknown().optional(),
  /** Outcomes that deliberately end the path: no port, and nothing may branch on them. */
  stopOutcomes: z.array(OutcomeIdSchema).max(WORKFLOW_CLASSIFIER_LIMITS.maxOptions + 1).optional(),
}

const ChoiceConfigSchema = z.object({
  ...sharedFields,
  kind: z.literal('choice'),
  /** 0–100. Below it the answer is `unsure` rather than the best guess; 0 always takes the guess. */
  minimumConfidence: z.number().int().min(0).max(100).optional(),
  options: z.array(z.object({
    description: DescriptionSchema.optional(),
    id: OutcomeIdSchema,
    label: OutcomeLabelSchema,
  })).min(WORKFLOW_CLASSIFIER_LIMITS.minOptions).max(WORKFLOW_CLASSIFIER_LIMITS.maxOptions),
})

const YesNoConfigSchema = z.object({
  ...sharedFields,
  kind: z.literal('yes_no'),
  noMeans: DescriptionSchema.optional(),
  /** 1–99. The answer is `yes` when the probability of yes reaches it. */
  threshold: z.number().int().min(1).max(99).optional(),
  yesMeans: DescriptionSchema.optional(),
})

const ScoreConfigSchema = z.object({
  ...sharedFields,
  /** Ranges of the 0–100 score, each from its `from` up to the next band's. */
  bands: z.array(z.object({
    from: z.number().int().min(0).max(99),
    id: OutcomeIdSchema,
    label: OutcomeLabelSchema,
  })).min(1).max(WORKFLOW_CLASSIFIER_LIMITS.maxBands),
  kind: z.literal('score'),
  /** The rubric the source is rated along, lowest first. */
  levels: z.array(z.string().trim().min(1).max(200))
    .min(WORKFLOW_CLASSIFIER_LIMITS.minLevels).max(WORKFLOW_CLASSIFIER_LIMITS.maxLevels),
})

/** A classify step's `input`. Keys the step does not own (designer layout) are ignored. */
export const WorkflowClassifierConfigSchema = z
  .discriminatedUnion('kind', [ChoiceConfigSchema, YesNoConfigSchema, ScoreConfigSchema])
  .superRefine((config, context) => {
    const unique = (values: string[], path: (index: number) => (string | number)[], message: string) => {
      const seen = new Set<string>()
      values.forEach((value, index) => {
        if (seen.has(value)) context.addIssue({ code: 'custom', path: path(index), message })
        seen.add(value)
      })
    }
    if (config.kind === 'choice') {
      unique(config.options.map((option) => option.id), (index) => ['options', index, 'id'], 'Outcome ids must be unique')
      unique(
        config.options.map((option) => option.label),
        (index) => ['options', index, 'label'],
        'Outcome names must be unique',
      )
      config.options.forEach((option, index) => {
        if (option.id === WORKFLOW_CLASSIFIER_UNSURE) {
          context.addIssue({
            code: 'custom', path: ['options', index, 'id'], message: `"${WORKFLOW_CLASSIFIER_UNSURE}" is reserved`,
          })
        }
      })
    }
    if (config.kind === 'score') {
      unique(config.bands.map((band) => band.id), (index) => ['bands', index, 'id'], 'Outcome ids must be unique')
      if (config.bands[0]!.from !== 0) {
        context.addIssue({ code: 'custom', path: ['bands', 0, 'from'], message: 'The first range starts at 0' })
      }
      config.bands.forEach((band, index) => {
        if (index > 0 && band.from <= config.bands[index - 1]!.from) {
          context.addIssue({
            code: 'custom', path: ['bands', index, 'from'], message: 'Each range starts above the one before it',
          })
        }
      })
    }
    const outcomes = listWorkflowClassifierOutcomes(config)
    const ids = new Set(outcomes.map((outcome) => outcome.id))
    ;(config.stopOutcomes ?? []).forEach((id, index) => {
      if (!ids.has(id)) {
        context.addIssue({ code: 'custom', path: ['stopOutcomes', index], message: `Unknown outcome "${id}"` })
      }
    })
    if (outcomes.every((outcome) => outcome.stops)) {
      context.addIssue({ code: 'custom', path: ['stopOutcomes'], message: 'At least one outcome needs a path out' })
    }
  })

export type WorkflowClassifierConfig = z.infer<typeof WorkflowClassifierConfigSchema>

/** The question as the decision model's evaluation protocol takes it. */
export type WorkflowClassifierQuestion =
  | { type: 'choice'; instructions: string; criteria: Record<string, string> }
  | { type: 'boolean'; instructions: string; criteria?: { true?: string; false?: string } }
  | { type: 'score'; instructions: string; criteria: string[] }

/** The model's answer in the same protocol. */
export type WorkflowClassifierProviderAnswer =
  | { type: 'choice'; choice: string; probabilities: Record<string, number> }
  | { type: 'boolean'; probability: number }
  | { type: 'score'; score: number; probabilities?: Record<string, number> }

export const buildWorkflowClassifierQuestion = (config: WorkflowClassifierConfig): WorkflowClassifierQuestion => {
  if (config.kind === 'choice') {
    return {
      type: 'choice',
      instructions: config.instructions,
      // The model reads the option's name as well as its description, so the name a
      // person typed is the key and an undescribed option describes itself.
      criteria: Object.fromEntries(
        config.options.map((option) => [option.label, option.description || option.label]),
      ),
    }
  }
  if (config.kind === 'yes_no') {
    const criteria = {
      ...(config.yesMeans ? { true: config.yesMeans } : {}),
      ...(config.noMeans ? { false: config.noMeans } : {}),
    }
    return {
      type: 'boolean',
      instructions: config.instructions,
      ...(Object.keys(criteria).length > 0 ? { criteria } : {}),
    }
  }
  return { type: 'score', instructions: config.instructions, criteria: config.levels }
}

/** What a classify step leaves in its output for later steps to bind. */
export type WorkflowClassifierResult = {
  /** Choice only: the best option, kept when the answer fell to `unsure`. */
  choice?: string
  /** False only for a choice below its minimum confidence. */
  confident: boolean
  kind: WorkflowClassifierKind
  label: string
  /** The outcome id the workflow follows. */
  outcome: string
  /** 0–100 per option id (choice) or per rubric level index (score). */
  probabilities?: Record<string, number>
  /**
   * 0–100: confidence in the chosen option, the probability of yes, or the
   * score along the rubric.
   */
  value: number
}

const percent = (fraction: number): number => Math.round(Math.min(Math.max(fraction, 0), 1) * 1000) / 10

export class WorkflowClassifierAnswerError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WorkflowClassifierAnswerError'
  }
}

/** Turns the model's answer into the one outcome the workflow follows. */
export const resolveWorkflowClassifierOutcome = (
  config: WorkflowClassifierConfig,
  answer: WorkflowClassifierProviderAnswer,
): WorkflowClassifierResult => {
  const outcomes = listWorkflowClassifierOutcomes(config)
  const named = (id: string) => outcomes.find((outcome) => outcome.id === id)?.label ?? id

  if (config.kind === 'choice') {
    if (answer.type !== 'choice') throw new WorkflowClassifierAnswerError('Expected a choice answer.')
    const chosen = config.options.find((option) => option.label === answer.choice)
    if (!chosen) throw new WorkflowClassifierAnswerError('The answer names an option this step does not have.')
    const value = percent(answer.probabilities[chosen.label] ?? 0)
    const confident = value >= (config.minimumConfidence ?? 0)
    const outcome = confident ? chosen.id : WORKFLOW_CLASSIFIER_UNSURE
    return {
      choice: chosen.id,
      confident,
      kind: 'choice',
      label: named(outcome),
      outcome,
      probabilities: Object.fromEntries(
        config.options.map((option) => [option.id, percent(answer.probabilities[option.label] ?? 0)]),
      ),
      value,
    }
  }

  if (config.kind === 'yes_no') {
    if (answer.type !== 'boolean') throw new WorkflowClassifierAnswerError('Expected a yes or no answer.')
    const value = percent(answer.probability)
    const outcome = value >= (config.threshold ?? WORKFLOW_CLASSIFIER_DEFAULT_THRESHOLD)
      ? WORKFLOW_CLASSIFIER_YES
      : WORKFLOW_CLASSIFIER_NO
    return { confident: true, kind: 'yes_no', label: named(outcome), outcome, value }
  }

  if (answer.type !== 'score') throw new WorkflowClassifierAnswerError('Expected a score answer.')
  const value = percent(answer.score / (config.levels.length - 1))
  // Bands ascend, so the last one that starts at or below the score holds it.
  const band = [...config.bands].reverse().find((candidate) => value >= candidate.from) ?? config.bands[0]!
  return {
    confident: true,
    kind: 'score',
    label: band.label,
    outcome: band.id,
    ...(answer.probabilities
      ? {
          probabilities: Object.fromEntries(
            Object.entries(answer.probabilities).map(([level, probability]) => [level, percent(probability)]),
          ),
        }
      : {}),
    value,
  }
}

/**
 * A step on one of a classifier's paths. It runs only when that classify step
 * completed with this outcome; otherwise it is marked skipped. A step under a
 * skipped classifier is skipped with it, so one marker per step is enough.
 */
export const WorkflowStepBranchSchema = z.object({
  outcome: OutcomeIdSchema,
  step: z.string().min(1),
}).strict()
export type WorkflowStepBranch = z.infer<typeof WorkflowStepBranchSchema>

/** Reads a stored step's `branch`, or undefined when it has none or it is malformed. */
export const readWorkflowStepBranch = (value: unknown): WorkflowStepBranch | undefined => {
  const parsed = WorkflowStepBranchSchema.safeParse(value)
  return parsed.success ? parsed.data : undefined
}

export const isWorkflowBranchTaken = (
  branch: WorkflowStepBranch,
  classifier: { output: unknown; status: string } | undefined,
): boolean =>
  classifier?.status === 'completed' && asRecord(classifier.output)['outcome'] === branch.outcome
