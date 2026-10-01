import { getDispatchControl } from '@nessie/db'
import { z } from 'zod'

import { assertGenuineControlRuntime } from './worker-control-purpose.js'
import { consumeOriginalSweep } from './worker-sweep-authority.js'
import type { WorkerDispatchRuntime } from './worker-dispatch-contract.js'

const changed = z.object({ changed: z.boolean() }).strict()
const workflow = z.union([z.object({ changed: z.literal(false) }).strict(),
  z.object({ changed: z.literal(true), workflowRunId: z.string().uuid(),
    stepRunId: z.string().uuid(), runFailed: z.literal(true) }).strict()])
const vault = z.object({ vaultSecretName: z.string().min(1).max(1024) }).strict().nullable()
const vaultCompletion = z.object({ completed: z.boolean() }).strict()
const outcome = z.enum(['deleted', 'deferred'])

/** Every function consumes only the original target installed by dispatch; callers supply no owner or target. */
export const createWorkerMechanicalServices = (runtime: WorkerDispatchRuntime) => {
  assertGenuineControlRuntime(runtime)
  const broker = getDispatchControl()
  return Object.freeze({
    reduceApprovalExpiry: () => consumeOriginalSweep(runtime, 'api_approval_expiry', async (cap, proof) =>
      changed.parse(await broker.reduceApprovalExpiry(cap, { ...proof }))),
    reduceAgentCardExpiry: () => consumeOriginalSweep(runtime, 'api_agent_card_expiry', async (cap, proof) =>
      changed.parse(await broker.reduceAgentCardExpiry(cap, { ...proof }))),
    reducePushPresenceExpiry: () => consumeOriginalSweep(runtime, 'api_push_presence_expiry', async (cap, proof) =>
      changed.parse(await broker.reducePushPresenceExpiry(cap, { ...proof }))),
    reduceLocalInferenceExpiry: () => consumeOriginalSweep(runtime, 'api_local_inference_expiry', async (cap, proof) =>
      changed.parse(await broker.reduceLocalInferenceExpiry(cap, { ...proof }))),
    reduceWorkflowStepExpiry: () => consumeOriginalSweep(runtime, 'workflow_step_reap', async (cap, proof) =>
      workflow.parse(await broker.reduceWorkflowStepExpiry(cap, { ...proof }))),
    reduceCommsReplyExpiry: () => consumeOriginalSweep(runtime, 'stale_comms_reply', async (cap, proof) =>
      changed.parse(await broker.reduceCommsReplyExpiry(cap, { ...proof }))),
    reduceImportStagingExpiry: () => consumeOriginalSweep(runtime, 'import_staging_expiry', async (cap, proof) =>
      changed.parse(await broker.reduceImportStagingExpiry(cap, { ...proof }))),
    deleteClaimedExpiredEvent: () => consumeOriginalSweep(runtime, 'realtime_replay_prune', async (cap, proof) =>
      changed.parse(await broker.deleteClaimedExpiredEvent(cap, { ...proof }))),
    pruneOriginalLearningCallback: () => consumeOriginalSweep(runtime, 'learning_callback_expiry', async (cap, proof) =>
      changed.parse(await broker.pruneOriginalLearningCallback(cap, { ...proof }))),
    readVaultTombstoneErasure: () => consumeOriginalSweep(runtime, 'model_subscription_vault_erasure',
      async (cap, proof) => vault.parse(await broker.readVaultTombstoneErasure(cap, { ...proof }))),
    completeVaultTombstoneErasure: (result: z.infer<typeof outcome>) => consumeOriginalSweep(runtime,
      'model_subscription_vault_erasure', async (cap, proof) => vaultCompletion.parse(
        await broker.completeVaultTombstoneErasure(cap, { ...proof, outcome: outcome.parse(result) }),
      )),
  })
}
