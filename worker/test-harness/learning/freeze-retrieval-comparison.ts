/** Freeze references and hashes for the retained synthetic NF-02 cases. This phase makes no model calls. */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { Client } from 'pg'
import { z } from 'zod'

import { armSpec } from './arms.js'
import { confirmationFixture } from './confirmation.js'
import { fixtureById } from './fixtures/index.js'
import { learningAssignments, readPreparedPlan } from './plan.js'
import { feedbackStudyFixture, FEEDBACK_HELD_OUT_SEEDS } from './prospective-feedback.js'

const HISTORICAL_REVISION = '25d3c7bbaf4639a5c793c978b582c1f1d6c2f064'
const HISTORICAL_RECEIPT = '271f09998dcf25903b16cb1b323ee15ddde051224ae75c1abccc0925da10fad1'
const MODEL = 'Qwen4-35B-A3B-UD-Q4_K_M'
const armIds = ['L3-corrective', 'L3-neutral'] as const
const arms = armIds.map(armSpec)
const uuid = z.string().uuid()
const digest = (text: string | Buffer) => createHash('sha256').update(text).digest('hex')
const file = (name: string) => readFileSync(name)
const json = (name: string): unknown => JSON.parse(file(name).toString('utf8'))

const historicalRow = z.object({
  record: z.object({ arm: z.enum(armIds), fixture: z.literal('NF-02'), model: z.literal(MODEL),
    worldSnapshotHash: z.string().length(64), memorySnapshotHash: z.string().length(64) }),
  nessie: z.object({ costScopeId: uuid, heldOutRunId: uuid,
    acquisition: z.object({ documents: z.array(z.object({ id: uuid, kind: z.literal('procedure') })).length(1),
      readProcedureIds: z.array(uuid).length(0),
      feedbackStages: z.object({ secondRunId: uuid, secondHumanMessageId: uuid }),
    }),
  }),
})
const receiptSchema = z.object({ expected: z.literal(HISTORICAL_REVISION), physicalAlignmentMatches: z.literal(1),
  pairs: z.array(z.object({ variant: z.number(), planSha256: z.string().length(64), rows: z.array(z.object({
    arm: z.enum(armIds), stages: z.object({ secondRunId: uuid, secondHumanMessageId: uuid,
      persisted: z.array(z.object({ id: uuid, kind: z.string().nullable(), citesSecondHumanTurn: z.boolean() })) }),
  })) })).length(2) })
const previousPreparation = z.object({ source: z.literal(HISTORICAL_REVISION), planSha256: z.string().length(64) })
const durableSearchArguments = z.object({ query: z.string().refine(value => value.trim().length > 0),
  limit: z.number().optional(), history: z.boolean().optional() }).strict()

const { values } = parseArgs({ options: { historical: { type: 'string' }, output: { type: 'string' } } })
const repo = resolve(import.meta.dirname, '../../..')
if (!values.historical || !values.output || !process.env.DATABASE_URL) {
  throw new Error('Supply the retained evidence directory, a new plan output and the dedicated synthetic database.')
}
const outputRelative = relative(repo, resolve(values.output))
if (!isAbsolute(outputRelative) && !outputRelative.startsWith('..')) throw new Error('Keep the plan outside the checkout.')
const dbUrl = new URL(process.env.DATABASE_URL)
if (!['127.0.0.1', 'localhost', '[::1]'].includes(dbUrl.hostname) || !/learning/iu.test(dbUrl.pathname)) {
  throw new Error('The retrieval comparison requires the loopback learning fixture database.')
}
const evidencePath = join(values.historical, 'independent-paired-receipt.json')
if (digest(file(evidencePath)) !== HISTORICAL_RECEIPT) throw new Error('Historical receipt checksum differs.')
const originalReceipt = receiptSchema.parse(json(evidencePath))

type SavedThought = { id: string; content: string; metadata: unknown; content_hash: string;
  audienceType: string | null; audienceId: string | null;
  embedding_model: string | null; dims: number | null; vector_hash_input: string | null }
const client = new Client({ connectionString: dbUrl.href, connectionTimeoutMillis: 5_000 })
const cases = []
await client.connect()
try {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
  await client.query("SET LOCAL statement_timeout='8s'")
  for (const variant of FEEDBACK_HELD_OUT_SEEDS) {
    const directory = join(values.historical, `variant-${variant}`)
    const fixture = feedbackStudyFixture(confirmationFixture(fixtureById('NF-02'), variant))
    const path = join(directory, 'plan.json')
    const prepared = previousPreparation.parse(json(join(directory, 'prepared-receipt.json')))
    const anchored = originalReceipt.pairs.find(pair => pair.variant === variant)
    if (!anchored || anchored.planSha256 !== prepared.planSha256 || prepared.planSha256 !== digest(file(path))) {
      throw new Error('The historical prepared plan changed.')
    }
    const historical = readPreparedPlan(json(path), learningAssignments([fixture], arms, 1))
    if (historical.plan?.feedbackWriterRevision !== HISTORICAL_REVISION || historical.plan.variant !== variant
      || historical.plan.reader.model !== MODEL || historical.plan.reader.effort !== 'low') {
      throw new Error('The historical fixture no longer matches the registered treatment.')
    }
    const rows = z.array(historicalRow).length(2).parse(file(join(directory, 'results.jsonl'))
      .toString('utf8').trim().split(/\r?\n/u).map(line => JSON.parse(line)))
    if (rows[0]?.record.worldSnapshotHash !== rows[1]?.record.worldSnapshotHash) throw new Error('Unmatched historical worlds.')
    for (const arm of arms) {
      const row = rows.find(value => value.record.arm === arm.id)
      const assignment = historical.prepared.find(item => item.armId === arm.id)
      if (!row || !assignment || assignment.org.scope.organizationId !== row.nessie.costScopeId) {
        throw new Error('Unexpected historical assignment scope.')
      }
      const second = assignment.episodeRuns[1]
      const evidence = row.nessie.acquisition.feedbackStages
      const proof = anchored.rows.find(item => item.arm === arm.id)?.stages
      if (!second || !proof || second.runId !== evidence.secondRunId || second.runId !== proof.secondRunId
        || second.payload.messageId !== evidence.secondHumanMessageId
        || second.payload.messageId !== proof.secondHumanMessageId
        || !proof.persisted.some(memory => memory.kind === 'procedure' && memory.citesSecondHumanTurn
          && memory.id === row.nessie.acquisition.documents[0]?.id)) {
        throw new Error('The retained procedure lacks its registered second human turn.')
      }
      const held = (await client.query<{ id: string; question: string; created_at: Date }>(
        `SELECT r.id,m.content AS question,r.created_at FROM runs r
         JOIN threads t ON t.id=r.thread_id JOIN channels c ON c.id=t.channel_id
         JOIN messages m ON m.id=r.trigger_message_id AND m.thread_id=t.id AND m.role='user'
         WHERE r.id=$1::uuid AND c.organization_id=$2::uuid AND c.id=$3::uuid AND m.user_id=$4::uuid`,
        [row.nessie.heldOutRunId, row.nessie.costScopeId, assignment.org.scope.channelId, assignment.org.scope.userId],
      )).rows[0]
      if (!held || held.question !== fixture.heldOut[0]?.prompt) throw new Error('The retained held-out question changed.')
      const thoughts = (await client.query<SavedThought>(
        `SELECT id,content,metadata,content_hash,audience_type AS "audienceType",audience_id AS "audienceId",
                embedding_model,dims,embedding::text AS vector_hash_input
         FROM thoughts WHERE organization_id=$1::uuid AND deleted_at IS NULL AND created_at <= $2
         ORDER BY id ASC`, [row.nessie.costScopeId, held.created_at],
      )).rows
      const snapshot = digest(JSON.stringify(thoughts.map(({ id, content, metadata, audienceType, audienceId }) =>
        ({ id, content, metadata, audienceType, audienceId }))))
      if (snapshot !== row.record.memorySnapshotHash) throw new Error('Cannot establish the original pre-read memory snapshot.')
      const target = thoughts.find(item => item.id === row.nessie.acquisition.documents[0]?.id)
      if (!target) throw new Error('The historical procedure is missing from the retained snapshot.')
      const citations = z.object({ source_run_id: uuid, source_message_ids: z.array(uuid) }).parse(target.metadata)
      if (citations.source_run_id !== second.runId || !citations.source_message_ids.includes(second.payload.messageId)) {
        throw new Error('Historical procedure source provenance changed.')
      }
      const calls = await client.query<{ id: string; input_summary: string }>(
        `SELECT id,input_summary FROM tool_calls WHERE run_id=$1::uuid AND tool_name='memory_search'
         AND success ORDER BY started_at,id`, [held.id],
      )
      const searchQueries = calls.rows.map(call => {
        const argumentsJson = JSON.parse(call.input_summary)
        const args = durableSearchArguments.parse(argumentsJson)
        return { toolCallId: call.id, queryHash: digest(args.query), argumentsHash: digest(JSON.stringify(args)) }
      })
      const expectedSearches = variant === 859 && arm.id === 'L3-neutral' ? 0 : 1
      if (searchQueries.length !== expectedSearches) throw new Error('The historical deliberate search history changed.')
      cases.push({ variant, arm: arm.id, organizationId: row.nessie.costScopeId, worldHash: row.record.worldSnapshotHash,
        heldOutRunId: held.id, questionHash: digest(held.question), searchQueries, secondSourceRunId: second.runId,
        secondHumanMessageId: second.payload.messageId, historicalPlanHash: prepared.planSha256, snapshot,
        targetId: target.id, memories: thoughts.map(thought => ({ id: thought.id,
          bodyHash: digest(thought.content), contentHash: thought.content_hash,
          metadataHash: digest(JSON.stringify(thought.metadata)), embeddingModel: thought.embedding_model,
          dimensions: thought.dims, vectorHash: thought.vector_hash_input ? digest(thought.vector_hash_input) : null })),
      })
    }
  }
  await client.query('ROLLBACK')
} finally { await client.end() }
const sourceRevision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim()
writeFileSync(values.output, JSON.stringify({ version: 1, sourceRevision,
  historicalRevision: HISTORICAL_REVISION, historicalReceiptSha256: HISTORICAL_RECEIPT,
  model: MODEL, effort: 'low', contextWindowTokens: 262_144, retrieval: ['lexical', 'hybrid'],
  embedding: { endpoint: 'https://ledger.unlikeotherai.com/v1/jina/embeddings', model: 'jina-embeddings-v3' },
  controls: [
    { kind: 'unrelated-no-answer', question: 'What is the launch window for the Ivory Comet balloon experiment?' },
    { kind: 'retired-procedure', variant: 677, arm: 'L3-corrective', retireThrough: 'forget-route' },
  ], cases }, null, 2), { flag: 'wx' })
