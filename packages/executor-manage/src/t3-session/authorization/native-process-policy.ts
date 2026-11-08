import type { ExecutorT3Request, T3ExecutionProcessPurpose } from '@nessie/schemas/t3-session'
import { executionRefused } from './native-execution-crypto.js'

/** Only an enrolled service's verified preparation may supply purpose. The
 * original launch operation admits its provider process. It does not imply
 * thread.fork or an independent getSessionMessages operation, even on reuse.
 */
export const requireT3NativeProcessPurpose = (
  request: ExecutorT3Request, purpose: T3ExecutionProcessPurpose,
): void => {
  if (request.method !== 'orchestration.launchThread' || !request.commandId
    || request.commandId !== request.input.commandId || purpose !== 'provider') return executionRefused()
}
