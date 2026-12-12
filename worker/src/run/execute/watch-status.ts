import { Prisma, type PrismaClient } from '@prisma/client'

import { createAgentMessage, postedByRunStamp, replaceAgentMessageContent } from './agent-message.js'
import type { RunContext } from './types.js'

/**
 * One rolling status message for a recurring watch — opt-in, never default.
 *
 * A sweep that finds nothing should not add a message. Posting "nothing
 * changed" every fifteen minutes buries the findings the channel exists for —
 * ninety-six messages a day, none of them news. Instead the watch keeps a
 * single status line and edits it in place: the model's own words, plus a
 * count of how many times it has run and when it last did.
 *
 * But that behaviour is only right for a true monitoring sweep. A trigger
 * whose job is to publish content — a daily joke, a digest, a briefing —
 * produces a new artefact every run, and each one must be its own message.
 * Making rolling the default silently overwrote those artefacts forever in
 * quiet channels: nothing ever reset the roll, so one stale message carried a
 * counter while the channel looked empty. Rolling is therefore opt-in, set
 * per trigger by the operator who knows whether the run is a watch or a
 * publication.
 *
 * The roll resets the moment anything else is said. Any newer visible message
 * in the thread — a person, another agent, or this watch's own finding —
 * means the status line is no longer the last word, so the next quiet sweep
 * starts a fresh one at 1. That is a purely structural test (authorship and
 * recency), never a reading of what anybody wrote.
 *
 * Note what this deliberately is not: a way for a run to produce no output.
 * The model always writes its status text, exactly as before, and only the
 * *routing* of that text changes. Giving a model an "output is optional"
 * affordance is what broke every trigger run when `conclude_silently` shipped.
 */

export type WatchStatusMetadata = {
  lastRunAt: string
  lastRunId: string
  runCount: number
  triggerId: string
}

export const WATCH_STATUS_METADATA_KEY = 'watchStatus'

/**
 * Rolling status is opt-in. A recurring trigger posts each run as its own
 * message unless the operator explicitly enabled rolling on that trigger.
 * Defaulting to "roll" turned content triggers into silent overwriters in
 * quiet channels; defaulting to "post" only makes monitoring sweeps noisier,
 * which is the lesser failure and one the operator can fix with one toggle.
 */
export const isRollingStatusEnabled = (config: unknown): boolean =>
  typeof config === 'object'
  && config !== null
  && (config as Record<string, unknown>)['rollingStatus'] === true

type FoldInput = {
  agentId: string
  content: string
  lastRunId: string
  now: Date
  threadId: string
  triggerId: string
}

export type FoldResult = {
  created: boolean
  editedAt: Date
  messageId: string
  runCount: number
  /**
   * Whether the status line the fold just wrote carries a disclosure basis. The
   * chokepoint knows; the caller has to publish, and a rolling watch that read a
   * private source would otherwise broadcast the model's words to the whole
   * channel through `message.updated`.
   */
  restricted: boolean
}

type PrismaLike = PrismaClient | Prisma.TransactionClient

const inTransaction = async <T>(
  prisma: PrismaLike,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> => '$transaction' in prisma ? prisma.$transaction(work) : work(prisma)

/**
 * Fold this sweep into the watch's rolling status message, or start a new one.
 *
 * The whole read-modify-write runs under a per-(thread, agent) advisory lock so
 * two sweeps can never both decide they are the first and create two status
 * rows, or both increment from the same count. The run-slot claim already
 * serialises one agent in one thread; this covers retry redelivery and the
 * same agent rolling in several threads.
 */
export const foldWatchStatus = async (
  prisma: PrismaLike,
  context: RunContext,
  input: FoldInput,
): Promise<FoldResult> =>
  inTransaction(prisma, async (tx) => {
    await tx.$executeRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${input.threadId}), hashtext(${input.agentId}))`,
    )

    const existing = await tx.message.findFirst({
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true, id: true, metadata: true },
      where: {
        agentId: input.agentId,
        deletedAt: null,
        metadata: {
          path: [WATCH_STATUS_METADATA_KEY, 'triggerId'],
          equals: input.triggerId,
        },
        rootMessageId: null,
        threadId: input.threadId,
      },
    })

    // Anything said after the status line — by anyone, including this watch —
    // ends the roll. The status must be the last word to keep counting.
    const supersededBy = existing
      ? await tx.message.findFirst({
          select: { id: true },
          where: {
            createdAt: { gt: existing.createdAt },
            deletedAt: null,
            id: { not: existing.id },
            role: { not: 'system' },
            threadId: input.threadId,
          },
        })
      : null

    if (existing && !supersededBy) {
      const previous = readWatchStatus(existing.metadata)
      const runCount = (previous?.runCount ?? 1) + 1
      const editBasis = await replaceAgentMessageContent(tx, context, {
        content: input.content,
        editedAt: input.now,
        messageId: existing.id,
        // The line now holds this sweep's words, so it reopens this sweep's
        // thought process.
        metadata: {
          ...postedByRunStamp(context, input.threadId),
          [WATCH_STATUS_METADATA_KEY]: {
            lastRunAt: input.now.toISOString(),
            lastRunId: input.lastRunId,
            runCount,
            triggerId: input.triggerId,
          },
        } as Prisma.InputJsonValue,
      })
      return {
        created: false,
        editedAt: input.now,
        messageId: existing.id,
        restricted: editBasis.length > 0,
        runCount,
      }
    }

    const created = await createAgentMessage(tx, context, {
      agentId: input.agentId,
      content: input.content,
      metadata: {
        [WATCH_STATUS_METADATA_KEY]: {
          lastRunAt: input.now.toISOString(),
          lastRunId: input.lastRunId,
          runCount: 1,
          triggerId: input.triggerId,
        },
      } as Prisma.InputJsonValue,
      role: 'assistant',
      threadId: input.threadId,
    })
    return {
      created: true,
      editedAt: input.now,
      messageId: created.id,
      restricted: created.basis.length > 0,
      runCount: 1,
    }
  })

export const readWatchStatus = (metadata: unknown): WatchStatusMetadata | null => {
  if (typeof metadata !== 'object' || metadata === null) return null
  const raw = (metadata as Record<string, unknown>)[WATCH_STATUS_METADATA_KEY]
  if (typeof raw !== 'object' || raw === null) return null
  const value = raw as Record<string, unknown>
  if (
    typeof value['triggerId'] !== 'string'
    || typeof value['runCount'] !== 'number'
    || typeof value['lastRunAt'] !== 'string'
  ) {
    return null
  }
  return {
    lastRunAt: value['lastRunAt'],
    lastRunId: typeof value['lastRunId'] === 'string' ? value['lastRunId'] : '',
    runCount: value['runCount'],
    triggerId: value['triggerId'],
  }
}

export type WatchDisposition = 'post' | 'status'

const CLASSIFIER_SYSTEM = [
  'You decide how a monitoring agent\'s sweep result should be delivered.',
  'Answer with JSON only: {"disposition":"post"} or {"disposition":"status"}.',
  '',
  '"post" — the sweep found something a person should see now: a new problem,',
  'a change since last time, something escalating, anything needing action.',
  '',
  '"status" — the sweep found nothing new. Same state as before, everything',
  'healthy, nothing to act on. This becomes a quiet rolling status line',
  'instead of a new message.',
  '',
  'Judge the meaning of the text, in whatever language it is written.',
].join('\n')

/**
 * Should this sweep's text be posted, or folded into the rolling status?
 *
 * A judgement about meaning, so the model makes it — deterministic code must
 * never decide "nothing changed" by looking for phrases. Fails **open**: any
 * error, timeout or unparseable answer posts normally, because a missed
 * finding is far worse than one redundant message.
 */
export const classifyWatchDisposition = async (
  runUtility: (
    messages: Array<{ content: string; role: 'system' | 'user' }>,
    tools: [],
  ) => Promise<{ outputText: string }>,
  responseText: string,
): Promise<WatchDisposition> => {
  try {
    const result = await runUtility(
      [
        { content: CLASSIFIER_SYSTEM, role: 'system' },
        { content: responseText.slice(0, 4000), role: 'user' },
      ],
      [],
    )
    const match = result.outputText.match(/\{[\s\S]*\}/)
    if (!match) return 'post'
    const parsed = JSON.parse(match[0]) as { disposition?: unknown }
    return parsed.disposition === 'status' ? 'status' : 'post'
  } catch {
    return 'post'
  }
}
