import type { ExecutorT3Result, ExecutorT3HttpReply } from '@nessie/schemas/t3-session'
import type { T3OperationRequest } from './operation-admission.js'
import { T3ReadReferences } from './read-references.js'
import { T3EnvironmentError } from './errors.js'

const refuse = (): never => { throw new T3EnvironmentError('T3_ENVIRONMENT_RESULT_AUTHORITY_UNBOUND') }
/** Concrete finite policies below with existing-thread/whole-source targets only.
 * This says nothing about runtime/lease readiness; the broker must bind those too.
 */
const actorFiniteMethods = ['orchestration.getArchivedShellSnapshot', 'orchestration.getThreadFamily',
  'orchestration.getThreadTitles', 'orchestration.getThreadProjection', 'orchestration.searchThread',
  'orchestration.getOlderSettledThreads', 'orchestration.shellSnapshot'] as const
export const supportsT3ActorFiniteOperation = (method: string): method is typeof actorFiniteMethods[number] =>
  actorFiniteMethods.some(candidate => candidate === method)
const requireThread = (request: T3OperationRequest, threadId: string): void => {
  const expected = request.kind === 'http-request'
    ? 'params' in request ? request.params.threadId : undefined
    : request.input && typeof request.input === 'object' && 'threadId' in request.input
      ? request.input.threadId : undefined
  if (expected !== threadId) throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
}

/** Typed original graph, not a recursive field-name heuristic. A page is atomic:
 * filtering after SQL pagination would corrupt original counts and cursors.
 */
export const t3ReadResultPolicy = (request: T3OperationRequest, reply: ExecutorT3Result | ExecutorT3HttpReply) => {
  const references = new T3ReadReferences()
  references.thread(reply.sourceThreadId)
  let wholeSource = false
  if (reply.kind === 'http-result') {
    switch (reply.endpoint) {
      case 'shellSnapshot':
        wholeSource = true
        reply.body.threads.forEach(row => references.shell(row))
        reply.body.archivedThreads.forEach(row => references.shell(row))
        break
      case 'threadSnapshot': case 'threadBoundedSnapshot':
        requireThread(request, reply.body.projection.thread.id)
        references.projection(reply.body.projection)
        break
      case 'threadTranscript':
        requireThread(request, reply.body.threadId)
        references.thread(reply.body.threadId)
        reply.body.items.forEach(row => references.projected(row))
        break
      case 'threadHistoryPage': reply.body.items.forEach(row => references.projected(row)); break
      default: { const exhaustive: never = reply; return exhaustive }
    }
    return { references, wholeSource }
  }
  switch (reply.method) {
    case 'orchestration.getThreadTitles': Object.keys(reply.result).forEach(id => references.thread(id)); break
    case 'orchestration.getArchivedShellSnapshot': case 'orchestration.getOlderSettledThreads':
      wholeSource = true
      reply.result.threads.forEach(row => references.shell(row))
      break
    case 'orchestration.getThreadFamily': reply.result.threads.forEach(row => references.shell(row)); break
    case 'orchestration.getWorktreeThreadIds': reply.result.threadIds.forEach(id => references.thread(id)); break
    case 'orchestration.getThreadProjection':
      requireThread(request, reply.result.thread.id)
      references.projection(reply.result)
      break
    case 'orchestration.getTurnItem':
      if (reply.result.item) references.item(reply.result.item)
      break
    // The original read graph resolves entry/run IDs inside the admitted input thread.
    case 'orchestration.searchThread': case 'orchestration.searchThreadStream': break
    case 'orchestration.subscribeThread': {
      const frame = reply.result
      switch (frame.kind) {
        case 'snapshot':
          requireThread(request, frame.projection.thread.id)
          references.projection(frame.projection)
          break
        case 'event': requireThread(request, frame.event.threadId); references.event(frame.event); break
        case 'synchronized': break
        // The pinned encoder deliberately cannot re-encode unknown events.
        case 'unknown-event': return refuse()
        default: { const exhaustive: never = frame; return exhaustive }
      }
      break
    }
    case 'orchestration.subscribeShell': {
      wholeSource = true
      const frame = reply.result
      switch (frame.kind) {
        case 'snapshot':
          frame.snapshot.threads.forEach(row => references.shell(row))
          frame.snapshot.archivedThreads.forEach(row => references.shell(row))
          break
        case 'thread.updated': references.shell(frame.thread); break
        case 'thread.removed': references.thread(frame.threadId); break
        case 'project.updated': case 'project.removed': case 'synchronized': break
        default: { const exhaustive: never = frame; return exhaustive }
      }
      break
    }
    // Item target authority is still required at request admission; this does not bypass it.
    case 'orchestration.subscribeCommandOutput': break
    default: return refuse()
  }
  return { references, wholeSource }
}
