import type { DeepWaterHandoffGuard } from './deepwater-handoff-guard.js'
import type { DeepWaterRunBinder } from './deepwater-run-binder.js'
import type { ToolDispatchResult } from './tool-dispatch.js'

/**
 * Route an already prepared call. This owns handoff delivery ordering only;
 * the supplied sender retains every original execution, credential and grant
 * check. Neither a managed flag nor a routing result provides admission.
 */
export const routeDeepWaterTool = async (input: {
  managed: boolean
  originalToolName: string
  toolCallId?: string
  args: Record<string, unknown>
  guard?: DeepWaterHandoffGuard
  binder?: DeepWaterRunBinder
  send: (toolCallId?: string, args?: Record<string, unknown>) => Promise<ToolDispatchResult>
}): Promise<{ result: ToolDispatchResult; acknowledgeDelivery?: () => void }> => {
  if (input.managed && input.guard?.bound) {
    const guard = input.guard
    const answer = await guard.dispatchDeepWater(
      input.originalToolName, input.toolCallId, input.args, input.send,
    )
    const deliveryToken = answer.deliveryToken
    return { result: answer.result,
      ...(deliveryToken ? { acknowledgeDelivery: () => guard.markDelivered(deliveryToken) } : {}) }
  }
  if (input.managed && input.binder) {
    return { result: (await input.binder.dispatch(
      input.originalToolName, input.toolCallId, input.args, input.send,
    )).result }
  }
  return { result: await input.send(input.toolCallId, input.args) }
}
