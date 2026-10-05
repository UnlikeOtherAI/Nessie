import { createHash } from 'node:crypto'

import {
  AgentStoreDetectorSchema,
  agentStoreDetectorRequirement,
  type AgentStoreAudience,
  type AgentStoreFinding,
  type AgentStoreFindingDetail,
} from '@nessie/schemas'
import { z } from 'zod'

/**
 * A finding as an item's row holds it (`AgentListingItem.findings`), and the
 * few things the two halves of the store must agree on about one
 * (docs/plans/2026-10-05-agent-store/03-architecture.md → "Checks").
 *
 * The prepare job writes findings; the publish services read them, join the
 * publisher's decisions and compute the gate. Neither half defines the shape:
 * it is here, with the digest a decision is bound to and the id a decision
 * names, so a finding one side wrote is the finding the other side reads.
 *
 * What a stored finding deliberately does not hold:
 * - `requirement` — it depends on the version's audience, which a publisher
 *   can change after the checks ran, so it is computed at every read.
 * - `decision` — a decision is the publisher's row
 *   (`AgentListingFindingDecision`), valid only while its `itemDigest` is the
 *   item's current `preparedDigest`.
 */
export const StoredAgentStoreFindingSchema = z.object({
  /** `agentStoreFindingId` of this finding over the item's current text. */
  id: z.string().min(1),
  detector: AgentStoreDetectorSchema,
  /** Offsets into the item's `preparedText`, in UTF-16 code units as a JS string indexes them. */
  start: z.number().int().nonnegative(),
  end: z.number().int().nonnegative(),
  /** 1-based line of `start`. */
  line: z.number().int().positive(),
  /** The inventory entry that matched, for `private.identifier` / `private.possible`; null otherwise. */
  match: z.string().nullable(),
  /** A judged finding's reason, in the model's words. Data: shown escaped, to its publisher and a reviewer. */
  rationale: z.string().nullable(),
}).strict()
export type StoredAgentStoreFinding = z.infer<typeof StoredAgentStoreFindingSchema>

const StoredAgentStoreFindingsSchema = z.array(StoredAgentStoreFindingSchema)

/**
 * The findings column, parsed. It throws on anything it does not recognise:
 * a column that cannot be read must stop the gate, never pass for "nothing
 * found".
 */
export const parseStoredFindings = (value: unknown): StoredAgentStoreFinding[] =>
  StoredAgentStoreFindingsSchema.parse(value)

/** `AgentListingItem.preparedDigest`: sha256 of the prepared text, lowercase hex. */
export const preparedTextDigest = (preparedText: string): string =>
  createHash('sha256').update(preparedText, 'utf8').digest('hex')

/**
 * A finding's id: stable while the item's text is unchanged, different after
 * any edit — which is what voids a decision made about the old text.
 */
export const agentStoreFindingId = (input: {
  itemId: string
  detector: StoredAgentStoreFinding['detector']
  start: number
  end: number
  preparedDigest: string
}): string =>
  createHash('sha256')
    .update(
      [input.itemId, input.detector, String(input.start), String(input.end), input.preparedDigest].join('\n'),
      'utf8',
    )
    .digest('hex')
    .slice(0, 16)

/** The 1-based line a character offset falls on. */
export const lineOfOffset = (text: string, offset: number): number => {
  let line = 1
  const end = Math.min(offset, text.length)
  for (let index = 0; index < end; index += 1) {
    if (text.charCodeAt(index) === 10) line += 1
  }
  return line
}

export type AgentStoreFindingDecisionRow = {
  findingId: string
  itemDigest: string
  decidedByUserId: string
  decidedAt: Date
}

/**
 * The decisions that still count for an item: those made about the text it
 * holds now. A decision whose digest no longer matches is void whether or not
 * its row has been deleted yet.
 */
export const currentFindingDecisions = <TDecision extends AgentStoreFindingDecisionRow>(
  item: { preparedDigest: string },
  decisions: readonly TDecision[],
): Map<string, TDecision> =>
  new Map(
    decisions
      .filter((decision) => decision.itemDigest === item.preparedDigest)
      .map((decision) => [decision.findingId, decision]),
  )

/**
 * A stored finding as the wire carries it for one audience and one reader.
 * A decision is reported only on a finding that asks for one: a kept finding
 * that must now be fixed — the audience widened — is not "kept".
 */
export const toWireFinding = (
  stored: StoredAgentStoreFinding,
  input: {
    audience: AgentStoreAudience
    decision: Pick<AgentStoreFindingDecisionRow, 'decidedAt' | 'decidedByUserId'> | null
    /** The reader, so the wire can say "you" without naming anybody else. */
    viewerUserId: string | null
  },
): AgentStoreFinding => {
  const requirement = agentStoreDetectorRequirement(stored.detector, input.audience)
  return {
    decision: input.decision && requirement === 'decide'
      ? {
        byViewer: input.viewerUserId !== null && input.decision.decidedByUserId === input.viewerUserId,
        keptAt: input.decision.decidedAt.toISOString(),
      }
      : null,
    detector: stored.detector,
    end: stored.end,
    id: stored.id,
    line: stored.line,
    match: stored.match,
    requirement,
    start: stored.start,
  }
}

/** The same, with the judged reason — for the item's publisher and a reviewer, never an installer. */
export const toWireFindingDetail = (
  stored: StoredAgentStoreFinding,
  input: Parameters<typeof toWireFinding>[1],
): AgentStoreFindingDetail => ({ ...toWireFinding(stored, input), rationale: stored.rationale })
