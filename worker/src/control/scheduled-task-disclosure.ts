import type { Prisma } from '@prisma/client'
import { insertMessageBasis, insertMessageDisclosureSources, isJsonRecord } from '@nessie/runtime'
import { z } from 'zod'

import {
  BasisScopeSchema, PrivateConversationSourceSchema, type ConsumedSourceSink,
} from '../run/execute/disclosure-basis.js'

/*
 * What a scheduled task's instructions were written from
 * (docs/standards/disclosure-boundaries.md → "Scheduled tasks"). A task's
 * instructions are saved as `config.prompt` and posted, when it fires, as the
 * hidden kickoff of an unattended run. So `schedule_task` saves beside them
 * the complete basis and private lineage of the run that wrote them — and an
 * amendment adds its own — and the fire stamps both on the kickoff, the same
 * two rows `schedule_message` stamps on its saved message
 * (`persistScheduledAgentMessage`). The fired run admits the kickoff's
 * lineage before its first turn (`admitTriggerMessageLineage`), so what it
 * says is restricted exactly as the creating run's reply would have been.
 */

export const TASK_DISCLOSURE_CONFIG_KEY = 'taskDisclosure'

const ScheduledTaskDisclosureSchema = z.object({
  basis: z.array(BasisScopeSchema),
  privateSources: z.array(PrivateConversationSourceSchema),
}).strict()
export type ScheduledTaskDisclosure = z.infer<typeof ScheduledTaskDisclosureSchema>

const keyOf = (value: unknown): string => JSON.stringify(value)
const union = <T>(left: readonly T[], right: readonly T[]): T[] =>
  [...new Map([...left, ...right].map((value) => [keyOf(value), value])).values()]

/** The saved disclosure, or null when the task carries none. A malformed one throws: it never reads as empty. */
export const readScheduledTaskDisclosure = (config: unknown): ScheduledTaskDisclosure | null => {
  if (!isJsonRecord(config) || config[TASK_DISCLOSURE_CONFIG_KEY] === undefined) return null
  return ScheduledTaskDisclosureSchema.parse(config[TASK_DISCLOSURE_CONFIG_KEY])
}

/** Everything this run read, added to what the task already carried; nothing is ever dropped. */
export const captureScheduledTaskDisclosure = (
  sink: Pick<ConsumedSourceSink, 'list' | 'privateConversationSources'> | undefined,
  previous: ScheduledTaskDisclosure | null = null,
): ScheduledTaskDisclosure => ({
  basis: union(previous?.basis ?? [], sink?.list() ?? []),
  privateSources: union(previous?.privateSources ?? [], sink?.privateConversationSources() ?? []),
})

/** Stamp the saved disclosure on the fire's kickoff message, before the run that reads it is started. */
export const stampScheduledTaskKickoff = async (
  tx: Prisma.TransactionClient,
  input: { messageId: string; organizationId: string; disclosure: ScheduledTaskDisclosure },
): Promise<void> => {
  await insertMessageBasis(tx, { messageId: input.messageId, organizationId: input.organizationId,
    basis: input.disclosure.basis })
  await insertMessageDisclosureSources(tx, { messageId: input.messageId, organizationId: input.organizationId,
    sources: input.disclosure.privateSources })
}

/** A listed task's instructions enter the run that lists them with the lineage they were written from. */
export const admitScheduledTaskDisclosure = (
  sink: Pick<ConsumedSourceSink, 'addAll' | 'addPrivateConversationSource'> | undefined,
  disclosure: ScheduledTaskDisclosure | null,
): void => {
  if (!sink || !disclosure) return
  sink.addAll(disclosure.basis)
  for (const source of disclosure.privateSources) sink.addPrivateConversationSource(source)
}
