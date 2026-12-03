import type { Prisma } from '@prisma/client'
import { executorCommandDigest } from './executor-command-codec.js'

// These terminal journal receipts identify an interrupted effect, not a rejected launch.
export const ambiguousStartDigests = ['EXECUTOR_COMMAND_UNKNOWN_OUTCOME', 'EXECUTOR_RESULT_REFUSED'].map(code =>
  executorCommandDigest({ code, success: false }))

export const unresolvedLocalStartWhere = {
  ticketStartSessionId: null,
  OR: [
    { state: 'leased', OR: [{ cancelRequestedAt: null }, { ticketStartDelivered: true }, { ticketStartDelivered: null }] },
    { state: { in: ['accepted', 'started'] } },
    { state: 'unknown_outcome', startedAt: { not: null } },
    { state: 'result_acknowledged', startedAt: { not: null }, resultDigest: { in: ambiguousStartDigests } },
  ],
} satisfies Prisma.ExecutorCommandWhereInput
