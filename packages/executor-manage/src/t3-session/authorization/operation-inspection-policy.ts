import type { ExecutorT3Request, ExecutorT3HttpRequest, ExecutorT3Target } from '@nessie/schemas/t3-session'
import { T3EnvironmentError } from './errors.js'

/** Inspection may observe a prospective original launch, but grants no effects. */
export const requireT3LaunchInspection = (request: ExecutorT3Request | ExecutorT3HttpRequest): void => {
  if (request.kind !== 'request' || request.method !== 'orchestration.launchThread' || !request.commandId
    || request.commandId !== request.input.commandId) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
  }
}

export const requireT3InspectionTargets = (
  environmentId: string, targets: readonly ExecutorT3Target[],
): void => {
  if (targets.some(target => target.environmentId && target.environmentId !== environmentId
    || target.kind === 'environment' && target.id !== environmentId)) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
  }
}

export type T3LaunchInspectionRequest = Extract<ExecutorT3Request, { method: 'orchestration.launchThread' }>
