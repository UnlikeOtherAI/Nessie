import type { Prisma } from '@prisma/client'
import type { WorkflowNodeResult } from '@nessie/schemas'

/** Only an adapter at the irreversible boundary may declare the reply lost. */
export class WorkflowUncertainEffect extends Error {
  constructor() { super('VERIFY_ORIGINAL_ATTEMPT') }
}

/** Only apply at the transaction boundary of a durable mutation. A transport
 * error during projection, inference or an access check cannot lose a commit. */
export function workflowCommitFailure(error: unknown): never {
  if (error && typeof error === 'object' && 'code' in error &&
      ['P1017', 'ECONNRESET', 'EPIPE'].includes(String(error.code))) throw new WorkflowUncertainEffect()
  throw error
}

export function workflowFailure(error: unknown): WorkflowNodeResult {
  if (error instanceof WorkflowUncertainEffect)
    return { state: 'reconciling', outcome: 'VERIFY_ORIGINAL_ATTEMPT', recovery: 'verify_original_attempt' }
  const deferred = !!error && typeof error === 'object' && 'authorityStatus' in error
  const message = error instanceof Error ? error.message.split(/[:,]/, 1)[0]! : ''
  const code = deferred ? 'AUTHORITY_REVOKED_REAUTHORIZE_INSTALLATION'
    : /^[A-Z][A-Z_0-9]{1,96}$/.test(message) ? message
      : error instanceof Error && ['AbortError', 'TimeoutError'].includes(error.name) ? 'STEP_TIMEOUT' : 'WORKFLOW_STEP_FAILED'
  return { state: 'failed', outcome: code, recovery: /AUTHORITY|GRANT_REQUIRED/.test(code) ? 'reauthorize' : 'retry' }
}

export async function saveWorkflowEffect(tx: Prisma.TransactionClient, runId: string, version: number,
  operation: string, outcome: WorkflowNodeResult) {
  const count = await tx.$executeRaw`
    INSERT INTO workflow_effect_receipts (operation_id, run_id, outcome)
    SELECT ${operation}::uuid, id, ${JSON.stringify(outcome)}::jsonb FROM workflow_runs_v2
    WHERE id = ${runId}::uuid AND status = 'running' AND version = ${version}
    FOR SHARE`
  if (!count) throw new Error('WORKFLOW_REVISION_CONFLICT')
}

export async function readWorkflowEffect(tx: Prisma.TransactionClient, runId: string, operation: string) {
  const [receipt] = await tx.$queryRaw<{ outcome: WorkflowNodeResult }[]>`
    SELECT outcome FROM workflow_effect_receipts WHERE run_id = ${runId}::uuid AND operation_id = ${operation}::uuid`
  return receipt?.outcome
}
