/**
 * The memory-service record a Nessie thought is admitted as: one record per
 * thought, named by it (docs/standards/agent-memories.md → "Learned recall and
 * admission"). Admission names the record, learned recall places what the
 * service finds by it, and Forget follows it back to the thought.
 */
const THOUGHT_RECORD = /^nessie-thought:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/u

/** The record a thought is admitted as, which is also its admission's idempotency key. */
export const thoughtRecordId = (thoughtId: string): string => `nessie-thought:${thoughtId}`

/** The Nessie thought a memory was admitted from, if its record names one. */
export const thoughtOfRecord = (recordId: string): string | null => THOUGHT_RECORD.exec(recordId)?.[1] ?? null
