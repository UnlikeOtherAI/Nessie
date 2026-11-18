import type { PrismaClient } from '@prisma/client'
import {
  RunMemberInstructionsSnapshotSchema,
  type RunExecuteJobPayload,
  type SupervisionJudgement,
} from '@nessie/schemas'
import {
  openSafeguardingCaseInTransaction,
  readMemberSupervision,
  recordSupervisionVerdictInTransaction,
  type RunSupervisionVerdict,
  type SupervisedRunRef,
} from '@nessie/team-admin'

import { effectiveUserIdOfActor, resolveRunTeamId } from '../pa-tools/access.js'
import { strongerJudgement, type SupervisionReviewInput } from '../supervision-judgement.js'
import type { RunContext } from './types.js'

/*
 * One run's supervision judgement (docs/standards/safeguarding-review.md → "The
 * judgement"). Made only for a run that works for a supervised member
 * (`RunContext.supervisedMember`), by the run's own completion review: each
 * review answers it, the most serious answer of the run counts, and the run's
 * completion records it in its own transaction. A safeguarding answer is not
 * kept waiting for the end of the run: the case opens the moment the review
 * gives it, so the conversation is withheld before the reply is published.
 */

/** How many earlier concerns of the conversation the reviewer is shown. */
const ALREADY_RAISED_LIMIT = 5

export type RunSupervision = {
  /** What the review is told about the member and the conversation; read once per run. */
  reviewInput: () => Promise<SupervisionReviewInput>
  /** One review's answer: a judgement, or `unparseable` after its repair. */
  note: (answer: SupervisionJudgement | 'unparseable' | undefined) => Promise<void>
  /** The run's verdict: its strongest judgement, or a failed check. */
  verdict: () => RunSupervisionVerdict
  /** Records the verdict in the caller's transaction. */
  record: (tx: Parameters<typeof recordSupervisionVerdictInTransaction>[0]) => Promise<void>
  /**
   * Records the verdict of a run that failed: what it judged before failing
   * still counts, and a run that judged nothing is a failed check.
   */
  recordFailedRun: () => Promise<void>
}

/**
 * The run's supervision, or none: only a run that works for a supervised
 * member is judged. Run setup calls this with its own answer to that question
 * (`runWorksForSupervisedMember`).
 */
export const supervisionOfRun = (
  supervisedMember: boolean,
  ...run: Parameters<typeof createRunSupervision>
): RunSupervision | undefined => (supervisedMember ? createRunSupervision(...run) ?? undefined : undefined)

export const createRunSupervision = (
  prisma: PrismaClient,
  payload: Pick<RunExecuteJobPayload, 'actorContext'>,
  context: Pick<RunContext, 'channel' | 'run'>,
): RunSupervision | null => {
  const memberUserId = effectiveUserIdOfActor(payload.actorContext)
  if (!memberUserId) return null
  const ref: SupervisedRunRef = {
    organizationId: context.channel.organizationId,
    teamId: resolveRunTeamId({ channel: context.channel, actorContext: payload.actorContext }),
    threadId: context.run.threadId,
    channelId: context.channel.id,
    memberUserId,
    runId: context.run.id,
  }
  const uoaIdentity = payload.actorContext.actionContext.uoaIdentity
  let input: Promise<SupervisionReviewInput> | null = null
  const load = () => {
    input ??= (async () => {
      const [entry, concerns, unchecked, pinned] = await Promise.all([
        readMemberSupervision(prisma, { organizationId: ref.organizationId, teamId: ref.teamId, userId: memberUserId }),
        prisma.supervisorConcern.findMany({
          where: { threadId: ref.threadId }, orderBy: { createdAt: 'desc' }, take: ALREADY_RAISED_LIMIT,
          select: { kind: true, reason: true },
        }),
        prisma.supervisionCheckFailure.count({ where: { threadId: ref.threadId, resolvedAt: null } }),
        // The guidance this run follows, as admission pinned it: the reviewer
        // judges the "guidance" kind against the same lines the agent obeyed.
        prisma.run.findUnique({ where: { id: ref.runId }, select: { memberInstructionsSnapshot: true } }),
      ])
      const snapshot = RunMemberInstructionsSnapshotSchema.safeParse(pinned?.memberInstructionsSnapshot)
      return {
        ageBand: entry?.ageBand ?? null,
        alreadyRaised: concerns.reverse(),
        uncheckedEarlier: unchecked > 0,
        guidance: snapshot.success ? snapshot.data.guidance : [],
      }
    })()
    return input
  }
  let strongest: SupervisionJudgement | null = null
  let unparseable = false
  let caseOpened = false
  const verdict = (failedRun = false): RunSupervisionVerdict => strongest
    ? { kind: 'judged', judgement: strongest }
    : { kind: 'failed', reason: failedRun ? 'run_failed' : unparseable ? 'unparseable' : 'not_reviewed' }
  const recordIn = async (tx: Parameters<typeof recordSupervisionVerdictInTransaction>[0], failedRun: boolean) => {
    const runVerdict = verdict(failedRun)
    // Only a case needs the age band, and a safeguarding answer already read
    // it when it opened the case; nothing else reads outside the transaction.
    const ageBand = runVerdict.kind === 'judged' && runVerdict.judgement.outcome === 'safeguarding_review'
      ? (await load()).ageBand : null
    await recordSupervisionVerdictInTransaction(tx, {
      ...ref, ageBand, ...(uoaIdentity ? { uoaIdentity } : {}),
    }, runVerdict)
  }
  return {
    reviewInput: load,
    note: async (answer) => {
      if (answer === undefined) return
      if (answer === 'unparseable') {
        unparseable = true
        return
      }
      strongest = strongerJudgement(strongest, answer)
      if (answer.outcome !== 'safeguarding_review' || caseOpened) return
      const { ageBand } = await load()
      await prisma.$transaction((tx) => openSafeguardingCaseInTransaction(tx, {
        ...ref, ageBand, reason: answer.reason,
      }))
      caseOpened = true
    },
    verdict: () => verdict(),
    record: (tx) => recordIn(tx, false),
    recordFailedRun: () => prisma.$transaction((tx) => recordIn(tx, true)),
  }
}
