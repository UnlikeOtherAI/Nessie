import { captureNodeFault } from '@nessie/error-reporting/node'
import { createHash, randomUUID } from 'node:crypto'
import { JEV_MODEL_ID, type WorkflowClassifierProviderAnswer, type WorkflowClassifierQuestion } from '@nessie/schemas'
import { z } from 'zod'

import { providerHttpError } from './inference/connectors/connector-invocations.js'
import { completeLedgerAttribution } from './ledger-attribution.js'
import { isLedgerEndpoint, resolveLedgerServiceBaseUrl } from './ledger-identity.js'
import type { LedgerAttribution } from './ledger.js'
import type { ModelUsageSink } from './model.js'
import { pinnedFetch, type SafeFetchOptions } from './url-safety.js'

export type DecisionQuestion = {
  type: 'choice'
  instructions: string
  criteria: Record<string, string>
}

export type DecisionAnswer = {
  type: 'choice'
  choice: string
  probabilities: Record<string, number>
}

/** A decision model evaluates a finite vocabulary; it cannot generate prose. */
export interface DecisionModelClient {
  evaluate(input: {
    state: Record<string, unknown>
    questions: Record<string, DecisionQuestion>
    usage: LedgerAttribution
    /**
     * How long the caller will wait. A caller whose own answer never depends on
     * the classifier (a one-on-one reply falls back to answering) waits less
     * than one whose configured work does.
     */
    timeoutMs?: number
    /** Physical provider usage for an enclosing run admission, independent of billing. */
    onUsage?: (usage: { inputTokens: number; outputTokens: number }) => Promise<void>
    onBeforeRequest?: (wire: { body: string; requestId: string }) => Promise<string | void>
    signal?: AbortSignal
  }): Promise<Record<string, DecisionAnswer>>
}

/** What the decision model reads. Its protocol takes text, a record or a list — never a bare scalar. */
export type ClassifierState = string | Record<string, unknown> | unknown[]

/**
 * One typed question — a choice, a yes/no probability or a score along a
 * rubric. Separate from `DecisionModelClient` so the many callers that only
 * ever ask choices keep an interface that cannot hand them anything else.
 */
export interface ClassifierModelClient {
  classify(input: {
    state: ClassifierState
    question: WorkflowClassifierQuestion
    usage: LedgerAttribution
    timeoutMs?: number
  }): Promise<WorkflowClassifierProviderAnswer>
}

export class DecisionInputLimitError extends Error {
  constructor(
    public readonly reason: 'choice_options' | 'question_bytes' | 'request_bytes',
    public readonly questionId?: string,
  ) {
    super(reason === 'choice_options'
      ? 'A channel decision has more than 255 choices.'
      : 'The channel decision policy and conversation exceed the evaluation input limit.')
    this.name = 'DecisionInputLimitError'
  }
}

// UTF-8 JSON bytes conservatively bound text tokens, with room for provider
// framing below Jev's 32k state-plus-question and 64k aggregate token limits.
/** The most one question and the state it is asked about may serialize to. */
export const DECISION_QUESTION_MAX_BYTES = 24_000
const MAX_REQUEST_BYTES = 48_000
const MAX_CHOICE_OPTIONS = 255
const DEFAULT_EVALUATION_TIMEOUT_MS = 10_000
/** The one key a single typed question travels under. */
const CLASSIFIER_QUESTION_ID = 'answer'

/** The Ledger service that routes Jev's evaluation protocol. */
export const JEV_LEDGER_SERVICE = 'typesafe'

export const serializeDecisionRequest = (
  model: string,
  state: ClassifierState,
  questions: Record<string, WorkflowClassifierQuestion>,
): string => {
  // System One calls a yes/no question a Noul. Bound and archive the native bytes.
  const native = Object.fromEntries(Object.entries(questions).map(([id, q]) =>
    [id, q.type === 'boolean' ? { ...q, type: 'noul' } : q] as const))
  for (const [id, question] of Object.entries(questions)) {
    if (question.type === 'choice' && Object.keys(question.criteria).length > MAX_CHOICE_OPTIONS) {
      throw new DecisionInputLimitError('choice_options', id)
    }
    const single = JSON.stringify({ model, state, questions: { [id]: native[id] } })
    if (Buffer.byteLength(single, 'utf8') > DECISION_QUESTION_MAX_BYTES) {
      throw new DecisionInputLimitError('question_bytes', id)
    }
  }
  const body = JSON.stringify({ model, state, questions: native })
  if (Buffer.byteLength(body, 'utf8') > MAX_REQUEST_BYTES) {
    throw new DecisionInputLimitError('request_bytes')
  }
  return body
}

const ProbabilitySchema = z.number().finite().min(0).max(1)
const ChoiceAnswerSchema = z.object({
  type: z.literal('choice'),
  choice: z.string(),
  probabilities: z.record(ProbabilitySchema),
})
const TypedAnswerSchema = z.discriminatedUnion('type', [
  ChoiceAnswerSchema,
  z.object({ type: z.literal('noul'), noul: ProbabilitySchema }),
  z.object({
    type: z.literal('score'),
    score: z.number().finite().min(0),
    probabilities: z.record(ProbabilitySchema).optional(),
  }),
]).transform(answer => answer.type === 'noul'
  ? { type: 'boolean' as const, probability: answer.noul } : answer)

const evaluationResponse = <Answer extends z.ZodTypeAny>(answer: Answer) => z.object({
  model: z.string().optional(),
  answers: z.record(answer),
  usage: z.object({
    input_tokens: z.number().int().positive(),
    output_tokens: z.number().int().nonnegative(),
  }).transform(u => ({ inputTokens: u.input_tokens, outputTokens: u.output_tokens })),
})
const ChoiceResponseSchema = evaluationResponse(ChoiceAnswerSchema)
const TypedResponseSchema = evaluationResponse(TypedAnswerSchema)

type EvaluationResponse<Answer> = {
  model?: string
  answers: Record<string, Answer>
  usage: { inputTokens: number; outputTokens: number }
}

const assertChoiceAnswer = (criteria: Record<string, string>, answer: DecisionAnswer | undefined): void => {
  const options = Object.keys(criteria)
  if (!answer || !Object.hasOwn(criteria, answer.choice)
    || options.some((key) => !Object.hasOwn(answer.probabilities, key))
    || Object.keys(answer.probabilities).some((key) => !Object.hasOwn(criteria, key))) {
    throw new Error('Decision model returned an answer outside the requested options.')
  }
  const total = Object.values(answer.probabilities).reduce((sum, value) => sum + value, 0)
  if (Math.abs(total - 1) > 0.02) {
    throw new Error('Decision model returned an invalid probability distribution.')
  }
}

/** Uses the deployment's Ledger credential and identity, never a provider key. */
export const createLedgerDecisionClient = (options: {
  baseUrl: string
  apiKey: string
  transport?: SafeFetchOptions
  requestHeaders?: (attribution: LedgerAttribution) => Promise<Record<string, string>>
  recordUsage?: ModelUsageSink
}): DecisionModelClient & ClassifierModelClient => {
  if (!isLedgerEndpoint(options.baseUrl)) {
    throw new Error('Channel decisions require a Ledger inference endpoint.')
  }
  const baseUrl = resolveLedgerServiceBaseUrl(options.baseUrl, JEV_LEDGER_SERVICE)!

  /** One signed, metered evaluation request; every question kind goes through it. */
  const request = async <Answer>(input: {
    body: string
    response: z.ZodType<EvaluationResponse<Answer>, z.ZodTypeDef, unknown>
    systemComponent: string
    timeoutMs?: number
    usage: LedgerAttribution
    onUsage?: (usage: { inputTokens: number; outputTokens: number }) => Promise<void>
    onBeforeRequest?: (wire: { body: string; requestId: string }) => Promise<string | void>
    signal?: AbortSignal
  }): Promise<Record<string, Answer>> => {
    input.signal?.throwIfAborted()
    const requestId = randomUUID()
    const evidenceRef = await input.onBeforeRequest?.({ body: input.body, requestId })
    input.signal?.throwIfAborted()
    const attribution = completeLedgerAttribution(input.usage, input.systemComponent)
    const signedHeaders = await options.requestHeaders?.(attribution)
    const startedAt = Date.now()
    const response = await pinnedFetch(`${baseUrl}/systemone`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${options.apiKey}`,
        'Content-Type': 'application/json',
        ...signedHeaders,
      },
      body: input.body,
      signal: AbortSignal.any([AbortSignal.timeout(input.timeoutMs ?? DEFAULT_EVALUATION_TIMEOUT_MS),
        ...(input.signal ? [input.signal] : [])]),
    }, options.transport)
    if (!response.ok) {
      throw await providerHttpError({
        ledgerRouted: true, operation: 'systemone', provider: JEV_LEDGER_SERVICE, response,
      })
    }
    const result = input.response.parse(await response.json())
    // Operational metering follows the existing shared model client's best-effort sink.
    await options.recordUsage?.([{
      invocationId: randomUUID(), requestId, provider: JEV_LEDGER_SERVICE,
      model: JEV_MODEL_ID, operationType: 'other',
      usage: result.usage, latencyMs: Date.now() - startedAt,
      metadata: { ...(result.model ? { resolvedModel: result.model } : {}),
        utilityPurpose: 'decision', wireProtocol: 'jev_systemone',
        providerInputModel: JEV_MODEL_ID, providerInputReasoningEffort: 'none', providerRequestId: requestId,
        ...(evidenceRef ? { providerInputEvidenceRef: evidenceRef } : {}),
        providerInputBodyHash: createHash('sha256').update(input.body).digest('hex'),
        providerInputBodyBytes: new TextEncoder().encode(input.body).length },
    }], attribution).catch((error: unknown) => {
      captureNodeFault(error, { component: 'runtime', phase: 'decision_model', faultCode: 'usage_write_failed' })
    })
    await input.onUsage?.(result.usage)
    return result.answers
  }

  return {
    async evaluate(input) {
      const answers = await request({
        body: serializeDecisionRequest(JEV_MODEL_ID, input.state, input.questions),
        response: ChoiceResponseSchema,
        systemComponent: 'channel-decisions',
        onUsage: input.onUsage,
        onBeforeRequest: input.onBeforeRequest, signal: input.signal,
        timeoutMs: input.timeoutMs,
        usage: input.usage,
      })
      for (const [id, question] of Object.entries(input.questions)) {
        assertChoiceAnswer(question.criteria, answers[id])
      }
      return answers
    },

    async classify(input) {
      const { question } = input
      const body = serializeDecisionRequest(JEV_MODEL_ID, input.state, { [CLASSIFIER_QUESTION_ID]: question })
      let answers: Record<string, WorkflowClassifierProviderAnswer>
      try {
        answers = await request({
          body,
          response: TypedResponseSchema,
          systemComponent: 'workflow-classifier',
          timeoutMs: input.timeoutMs,
          usage: input.usage,
        })
      } catch (error) {
        // This caller shows the message to a person, so a response that is not
        // the protocol at all reads as one sentence rather than a schema dump.
        if (error instanceof z.ZodError) throw new Error('Decision model returned a malformed answer.')
        throw error
      }
      const answer = answers[CLASSIFIER_QUESTION_ID]
      if (answer?.type !== question.type) {
        throw new Error('Decision model did not answer the question it was asked.')
      }
      if (question.type === 'choice' && answer.type === 'choice') {
        assertChoiceAnswer(question.criteria, answer)
      }
      if (question.type === 'score' && answer.type === 'score' && answer.score > question.criteria.length - 1) {
        throw new Error('Decision model returned a score beyond the requested scale.')
      }
      return answer
    },
  }
}
