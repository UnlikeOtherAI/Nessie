import type { ExecuteToolFn, PrepareToolFn } from '../run/tool-batch.js'
import { runWorkerExternalOperation } from './claim-context.js'

/** Prepared and immediate tool calls keep the same original claim at dispatch and output. */
export const bindToolDispatchToWorkerClaims = (dispatch: {
  executeTool: ExecuteToolFn
  prepareTool?: PrepareToolFn
}): { executeTool: ExecuteToolFn; prepareTool?: PrepareToolFn } => ({
  executeTool: (...args) => runWorkerExternalOperation(() => dispatch.executeTool(...args)),
  ...(dispatch.prepareTool ? {
    prepareTool: async (...args: Parameters<PrepareToolFn>) => {
      const prepared = await runWorkerExternalOperation(() => dispatch.prepareTool!(...args))
      if (prepared.kind === 'suspend') return prepared
      return { ...prepared, execute: (signal?: AbortSignal) =>
        runWorkerExternalOperation(() => prepared.execute(signal)) }
    },
  } : {}),
})
