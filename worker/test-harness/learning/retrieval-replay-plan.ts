import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { z } from 'zod'

import { FEEDBACK_HELD_OUT_SEEDS } from './prospective-feedback.js'

export const REPLAY_CHAT_BASE = 'http://127.0.0.1:18080/v1'
export const REPLAY_CHAT_MODEL = 'Qwen4-35B-A3B-UD-Q4_K_M'
export const REPLAY_EMBEDDING_BASE = 'https://ledger.unlikeotherai.com/v1/jina'
export const REPLAY_EMBEDDING_MODEL = 'jina-embeddings-v3'
export const REPLAY_HISTORY_SHA = '25d3c7bbaf4639a5c793c978b582c1f1d6c2f064'
export const REPLAY_RECEIPT_HASH = '271f09998dcf25903b16cb1b323ee15ddde051224ae75c1abccc0925da10fad1'
export const REPLAY_UNRELATED_QUESTION = 'What is the launch window for the Ivory Comet balloon experiment?'
export const REPLAY_ARMS = ['L3-corrective', 'L3-neutral'] as const
export const REPLAY_MODES = ['lexical', 'hybrid'] as const
export type RetrievalLane = typeof REPLAY_MODES[number]

export const replayHash = (text: string | Buffer) => createHash('sha256').update(text).digest('hex')
const uuid = z.string().uuid()
const sha = z.string().regex(/^[0-9a-f]{64}$/u)
const revision = z.string().regex(/^[0-9a-f]{40}$/u)

export const durableSearchArguments = z.object({ query: z.string().refine(value => value.trim().length > 0),
  limit: z.number().optional(), history: z.boolean().optional() }).strict()

const savedMemory = z.object({ id: uuid, bodyHash: sha, contentHash: sha, metadataHash: sha,
  embeddingModel: z.string().nullable(), dimensions: z.number().int().positive().nullable(), vectorHash: sha.nullable() })
const replayCase = z.object({ variant: z.union([z.literal(677), z.literal(859)]), arm: z.enum(REPLAY_ARMS),
  organizationId: uuid, worldHash: sha, heldOutRunId: uuid, questionHash: sha,
  searchQueries: z.array(z.object({ toolCallId: uuid, queryHash: sha, argumentsHash: sha })).max(1),
  secondSourceRunId: uuid, secondHumanMessageId: uuid, historicalPlanHash: sha, snapshot: sha,
  targetId: uuid, memories: z.array(savedMemory).min(1).max(32) })
export type FrozenRetrievalCase = z.infer<typeof replayCase>
export type FrozenMemory = z.infer<typeof savedMemory>

const frozenRetrievalPlan = z.object({
  version: z.literal(1), sourceRevision: revision,
  historicalRevision: z.literal(REPLAY_HISTORY_SHA), historicalReceiptSha256: z.literal(REPLAY_RECEIPT_HASH),
  model: z.literal(REPLAY_CHAT_MODEL), effort: z.literal('low'), contextWindowTokens: z.literal(262_144),
  retrieval: z.tuple([z.literal('lexical'), z.literal('hybrid')]),
  embedding: z.object({ endpoint: z.literal(`${REPLAY_EMBEDDING_BASE}/embeddings`), model: z.literal(REPLAY_EMBEDDING_MODEL) }),
  controls: z.tuple([
    z.object({ kind: z.literal('unrelated-no-answer'), question: z.literal(REPLAY_UNRELATED_QUESTION) }),
    z.object({ kind: z.literal('retired-procedure'), variant: z.literal(677), arm: z.literal('L3-corrective'),
      retireThrough: z.literal('forget-route') }),
  ]),
  cases: z.array(replayCase).length(4),
})
export type FrozenRetrievalPlan = z.infer<typeof frozenRetrievalPlan>

export const confirmRetrievalPlan = (raw: unknown, sourceRevision: string): FrozenRetrievalPlan => {
  const plan = frozenRetrievalPlan.parse(raw)
  if (plan.sourceRevision !== sourceRevision) throw new Error('Retrieval plan revision differs from the checkout.')
  const expected = FEEDBACK_HELD_OUT_SEEDS.flatMap(variant => REPLAY_ARMS.map(arm => `${variant}/${arm}`))
  if (plan.cases.some((item, index) => `${item.variant}/${item.arm}` !== expected[index]
    || item.searchQueries.length !== (item.variant === 859 && item.arm === 'L3-neutral' ? 0 : 1)
    || item.memories.filter(memory => memory.id === item.targetId).length !== 1)
    || new Set(plan.cases.map(item => item.organizationId)).size !== 4) {
    throw new Error('The retrieval plan differs from the four registered independent source assignments.')
  }
  return plan
}

export const readReplayJson = (file: string): unknown => JSON.parse(readFileSync(file, 'utf8'))
