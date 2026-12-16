import { randomUUID } from 'node:crypto'
import { renderProcedureMarkdown } from '@remember-ninja/learning'
import type { DecisionModelClient } from '@nessie/runtime'
import { captureActorAuthorityReference, EMBEDDING_DIMENSIONS } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import type { Pool } from 'pg'
import { runMemorySaveTool } from '../../src/run/pa-tools/memory-tools.js'
import { buildRunMemoryConsolidationJobPayload, executeRunMemoryConsolidationJob, executePracticeReviewJob }
  from '../../src/run/memory-consolidation.js'
import type { PracticeInference } from '../../src/run/team-practice.js'
import { toolRun } from './memory-tool-fixture.js'
import { type Seed } from './memory-gating-fixture.js'

export const original = 'A customer got two confirmations from Acme via OrbitBee. See booking INV-2041.'
export const applicability = 'When a form submits a transaction.'
export const body = (steps: string) => renderProcedureMarkdown({ applicability, steps,
  'evidence-and-limitations': 'Check saved records and confirmations.' })
export const initial = { title: 'Check repeat submissions', applicability, examples: [],
  body: body('For bookings, check the confirmations from our calendar supplier.') }
export const revised = { title: 'Test retries', applicability, examples: ['Retry while waiting.'],
  body: body('Delay the first response and retry before it arrives. One user action should have one effect.') }
export const method = { source: 'method', identifiers: ['OrbitBee', 'Acme'] }
export const vector = [1, ...Array<number>(EMBEDDING_DIMENSIONS - 1).fill(0)]
export type Entry = { title: string; applicability: string; examples: string[]; body: string }

export const scenario = async (prisma: PrismaClient, pool: Pool, s: Seed, deferOrigin = false) => {
  const channelId = s.financeRoomId
  const { agentId, organizationId, teamId } = s
  await prisma.agent.update({ where: { id: agentId }, data: { memoryEnabled: true } })
  const ids = { id: randomUUID(), threadId: randomUUID() }
  const thread = await prisma.thread.create({ data: { id: ids.threadId, channelId, title: 'Synthetic practice' } })
  const message = await prisma.message.create({ data: { threadId: thread.id, role: 'user', userId: s.ceoId,
    content: original, createdAt: new Date(Date.now() - 1000) } })
  const run = await prisma.run.create({ data: { id: ids.id, agentId, threadId: thread.id, status: 'completed',
    finishedAt: new Date(), triggerMessageId: message.id } })
  const task = await prisma.task.create({ data: { agentId, organizationId, projectId: s.financeProjectId,
    runId: run.id, title: 'Synthetic case' } })
  const fixture = await toolRun(prisma, pool, s, { agentKind: 'shared', channelId, systemChannelType: null },
    { live: true, userId: s.ceoId, messageId: message.id })
  fixture.run.run = ids
  const actor = fixture.context.actorContext
  if (!deferOrigin) await prisma.run.update({ where: { id: run.id }, data: {
    authorizationOrigin: captureActorAuthorityReference(actor), authorityCapturePending: false,
  } })
  const payload = buildRunMemoryConsolidationJobPayload({ agentId, runId: run.id, threadId: thread.id, taskId: task.id,
    actorContext: { ...actor, actionContext: { ...actor.actionContext, channelId, agentId, teamId },
      tenant: { ...actor.tenant, channelId, projectId: s.financeProjectId } } } as never)
  const nominate = (entry: Entry = initial, kind = 'example', extra = {}) => {
    const { body: content, ...teamPractice } = entry
    return runMemorySaveTool(fixture.context, { kind, content, teamPractice, ...extra })
  }
  const stages = { extracted: 0, durable: 0 }
  const save = (kind: string, content: string) => runMemorySaveTool(fixture.context, { kind, content })
  const states: unknown[] = []
  const rewrites: unknown[] = []
  const embeddings: string[] = []
  const reviews = () => prisma.teamPracticeReview.findMany({ where: { runId: run.id }, orderBy: { attempt: 'asc' } })
  const shared = () => prisma.thought.findMany({ where: { organizationId, audienceType: 'team', deletedAt: null } })
  const execute = async (choices: string[], options: {
    beforeExtraction?: () => Promise<void>
    extractionFailure?: boolean; phase?: 'review' | 'consolidate'; automaticTools?: string[]
    automatic?: Entry; additional?: Entry[]; client?: PrismaClient; about?: string; beforeSave?: () => Promise<unknown>
    revision?: Entry; beforeEmbed?: () => Promise<void>; infer?: PracticeInference; replaces?: string[]
  } = {}) => {
    const decisionClient: DecisionModelClient = { evaluate: async ({ state, questions }) => {
      const practice = questions.practice
      const key = practice ? 'practice' : 'durable'
      if (practice) states.push(state)
      else stages.durable++
      let choice = practice ? choices.shift()! : options.automatic ? 'durable' : 'nothing'
      if (choice === 'outage') throw new Error('Unavailable')
      if (choice === 'timeout') {
        await new Promise(resolve => setTimeout(resolve, 4250))
        choice = 'share'
      }
      if (choice === 'revise') choice = 'revise_dependency'
      if (choice === 'share') await options.beforeSave?.()
      const probabilities = Object.fromEntries(Object.keys(questions[key]!.criteria)
        .map(option => [option, option === choice ? 1 : 0]))
      if (choice === 'unsure') return { [key]: { type: 'choice', choice: 'share',
        probabilities: { share: 0.55, private: 0.45 } } }
      return { [key]: { type: 'choice', choice, probabilities } }
    } }
    const deps: Parameters<typeof executeRunMemoryConsolidationJob>[0] = {
      prisma: options.client ?? prisma, captureConfig: { pool, decisionClient,
      modelClient: { embeddingModel: 'test', embed: async (text: string) => {
        embeddings.push(text)
        await options.beforeEmbed?.()
        return vector
      },
        embedMany: async (texts: string[]) => { embeddings.push(...texts)
          return texts.map(() => vector) } } as never },
    practiceInference: options.infer ?? (async (_, data) => {
      if (Object.hasOwn(data as object, 'reason')) { rewrites.push(data); return options.revision ?? revised }
      return method
    }),
    candidateExtractor: async () => {
      stages.extracted++
      await options.beforeExtraction?.()
      if (options.extractionFailure) throw new Error('Extraction unavailable')
      return { candidates: options.automatic
      ? [options.automatic, ...options.additional ?? []].map(entry => ({
      kind: 'example', subject: 'other', content: entry.body, descriptor: entry.title,
      ...(options.about ? { about: options.about } : {}),
      applicability, procedure: { toolNames: options.automaticTools ?? [] }, uncertainty: 0.5, provenance: 'observed',
      sourceMessageIds: [message.id], importance: 0.8, namesPrivate: false, usableInFrontOfOthers: true,
      supersedes: options.replaces ?? [],
    })) : [] }
    } }
    if (options.phase !== 'review') await executeRunMemoryConsolidationJob(deps, payload)
    if (options.phase !== 'consolidate') await executePracticeReviewJob(deps, payload)
  }
  return { payload, actor, stages, save, execute, nominate, reviews, shared, states, rewrites, embeddings,
    run, message }
}
