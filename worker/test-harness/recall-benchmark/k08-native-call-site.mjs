import { AsyncLocalStorage } from 'node:async_hooks'

const callSite = new AsyncLocalStorage()
let sequence = 0

export const getK08CallSite = () => callSite.getStore()

const utilityRole = (options) => {
  switch (options?.utilityPurpose) {
    case 'follow_up_review': return 'completion-review'
    case 'reviewer': return 'reviewer'
    case 'utility':
    case undefined: return 'utility'
    default: return 'unknown'
  }
}

/** The roles are assigned at the worker's actual invocation functions, before provider serialization. */
export function tagK08InferenceFactory(createRunInference) {
  return function (...args) {
    const context = args[2]
    const original = Reflect.apply(createRunInference, this, args)
    const scope = { runId: context?.run?.id, channelId: context?.channel?.id, threadId: context?.run?.threadId }
    const complete = Object.values(scope).every(id => typeof id === 'string' && id.length > 0)
    const call = (role, owner, key, argv) => callSite.run({
      ...scope, role: complete ? role : 'unknown', ordinal: ++sequence,
    }, () => Reflect.apply(owner[key], owner, argv))
    return {
      ...original,
      runMain: (...argv) => call('main', original, 'runMain', argv),
      runUtility: (...argv) => call(utilityRole(argv[2]), original, 'runUtility', argv),
      runWorker: (...argv) => call('worker', original, 'runWorker', argv),
      lowCostHelper: {
        ...original.lowCostHelper,
        run: (...argv) => call('utility', original.lowCostHelper, 'run', argv),
      },
    }
  }
}
