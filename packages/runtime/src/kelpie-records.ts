import type { Prisma, PrismaClient } from '@prisma/client'
import type { KelpieJob, KelpieOwner } from '@nessie/schemas'
import { KelpieJobSchema } from '@nessie/schemas'
import {
  AT_REST_SECRET_PURPOSE, decryptWithKeyRing, encryptWithKeyRing, toEncryptionKeyRing,
  type EncryptionKeyRingInput, type EncryptedParts,
} from './secret-crypto.js'

export type KelpieStore = Pick<PrismaClient, '$executeRaw' | '$queryRaw'>
export type KelpieJobRecord = {
  id: string; device_id: string; owner_issuer: string; owner_subject: string; organization_id: string;
  team_id: string; agent_id: string; thread_id: string; run_id: string; tool_call_id: string;
  operation: KelpieJob['operation']; tab_id: string | null; tab_version: string | null;
  attempt_id: string; command_seq: number; event_seq: number; state: KelpieJob['state'];
  input_ciphertext: string; result_ciphertext: string | null; deadline: Date;
  cancel_requested_at: Date | null; waiter_registered_at: Date | null; created_at: Date; finished_at: Date | null;
  requester_user_id: string; resume_state: unknown; wait_run_id: string | null; resumed_run_id: string | null;
  cancel_acknowledged_at: Date | null;
}
export type KelpieTerminalHook = ((tx: Prisma.TransactionClient, job: KelpieJobRecord) => Promise<void>) & {
  /** Authority preparation runs before product locks; denial returns an explicit no-op wake. */
  prepare?: (jobId: string) => Promise<KelpieTerminalHook>
}
export class KelpieError extends Error {
  constructor(readonly code: string, readonly statusCode: number, message: string) { super(message) }
}
export const kelpieNotFound = (): never => { throw new KelpieError('KELPIE_NOT_FOUND', 404, 'Kelpie resource not found.') }
export const kelpieUnavailable = (): never => {
  throw new KelpieError('KELPIE_UNAVAILABLE', 409, 'Kelpie is unavailable, paused, or signed out.')
}
export const kelpieTerminal = (state: string): boolean => ['completed', 'failed', 'cancelled', 'expired'].includes(state)
export const sealKelpie = (ring: EncryptionKeyRingInput, value: unknown): string =>
  JSON.stringify(encryptWithKeyRing(toEncryptionKeyRing(ring), AT_REST_SECRET_PURPOSE.kelpieJob, JSON.stringify(value)))
export const openKelpie = <T>(ring: EncryptionKeyRingInput, value: string): T =>
  JSON.parse(decryptWithKeyRing(toEncryptionKeyRing(ring), AT_REST_SECRET_PURPOSE.kelpieJob,
    JSON.parse(value) as EncryptedParts).plaintext) as T
export const kelpieJobView = (ring: EncryptionKeyRingInput, row: KelpieJobRecord): KelpieJob => {
  const result = row.result_ciphertext ? openKelpie<{ output?: Record<string, unknown>; error?: string }>(
    ring, row.result_ciphertext) : null
  return KelpieJobSchema.parse({ id: row.id, deviceId: row.device_id, teamId: row.team_id,
    runId: row.run_id, agentId: row.agent_id, threadId: row.thread_id, toolCallId: row.tool_call_id,
    operation: row.operation, tabId: row.tab_id, tabVersion: row.tab_version, state: row.state,
    output: result?.output ?? null, error: result?.error ?? null, deadline: row.deadline.toISOString(),
    createdAt: row.created_at.toISOString(), finishedAt: row.finished_at?.toISOString() ?? null })
}
export const kelpieOwnerMatches = (row: { owner_issuer: string; owner_subject: string }, owner: KelpieOwner): boolean =>
  row.owner_issuer === owner.issuer && row.owner_subject === owner.subject
