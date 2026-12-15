import type { BellaJob, DevBuildStop } from '@nessie/schemas'
import type { builderellaController } from '@nessie/runtime'
import { currentAttempt } from './build-observations.js'
import { projectJob, projectWorkers, stopProof, type BuildScope } from './build-projection.js'

type Control = Pick<Awaited<ReturnType<typeof builderellaController>>, 'identity' | 'fleet' | 'job' | 'cancel'>

export const stopReceipt = (job: BellaJob, subscription: boolean) => {
  const attempt = currentAttempt(job)
  if (job.phase === 'finished') {
    if (job.outcome?.type !== 'cancelled') return 'changed'
    return !attempt || (attempt.released_at && job.cleanup === 'released') ? 'stopped' : 'unconfirmed'
  }
  return job.cancel_requested ? 'requested' : subscription ? 'detached' : 'unconfirmed'
}

export const dispatchStop = async (scope: BuildScope, client: Control, id: string, input: DevBuildStop) => {
  const control = scope.grant.control
  if (!control || client.identity.principal_id !== control.principalId || !['developer', 'admin'].includes(client.identity.role)) {
    return 'changed'
  }
  const fleet = await client.fleet()
  const age = fleet.server_time - input.observedAt
  if (age < 0 || age > 45_000 || fleet.reconciling) return 'changed'
  const job = await client.job(id)
  if (job.id !== id) return 'changed'
  const current = projectJob(scope, fleet, null, projectWorkers(scope, fleet), job, true)
  if (!current?.stop || input.proof !== stopProof(scope, job, fleet.controller_epoch, input.observedAt)) return 'changed'
  const key = control.subscriptions.find(s => s.jobId === job.id)?.buildKey
  const receipt = await client.cancel(id, key)
  if (receipt.id !== id || receipt.principal_id !== job.principal_id || receipt.project_id !== job.project_id
    || receipt.snapshot_id !== job.snapshot_id || receipt.environment_id
    || currentAttempt(receipt)?.id !== currentAttempt(job)?.id
    || currentAttempt(receipt)?.generation !== currentAttempt(job)?.generation) return 'unconfirmed'
  return stopReceipt(receipt, !!key)
}
