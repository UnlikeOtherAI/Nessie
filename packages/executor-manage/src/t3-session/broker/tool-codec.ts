import {
  decodeExecutorT3Request, encodeExecutorT3Request, encodeExecutorT3LaneReply,
  executorT3ToolOperations, decodeExecutorT3ToolInput, type ExecutorT3Request, type ExecutorT3Routing,
  type ExecutorT3ToolOperation, type ExecutorT3ToolRequest, type ExecutorT3LaneReply,
} from '@nessie/schemas/t3-session'
import { boundedCodingSessionToolResult } from '../../coding-session-tool-adapter.js'
import { object, requireT3 } from './validation.js'
import * as Schema from 'effect/Schema'

/** Reconnect the original method/input union after tool discovery. Caller
 * descriptors never replace the registry's codec or select an arbitrary method.
 * Routing comes from the admitted signed lane, not tool arguments.
 */
export function snapshotT3ToolInput(operation: ExecutorT3ToolOperation, request: ExecutorT3ToolRequest) {
  const canonical = executorT3ToolOperations().find(candidate => candidate.name === operation.name)
  requireT3(canonical && canonical.kind === 'finite' && operation.method === canonical.method
    && operation.command === canonical.command && request.method === canonical.method,
  'T3_TOOL_OPERATION_MISMATCH')
  object(request, ['method', 'executorId', 'environmentId', 'commandId', 'input'])
  const { method: _method, ...input } = request
  return decodeExecutorT3ToolInput(canonical,
    Schema.encodeSync(Schema.toCodecJson(canonical.inputCodec))(input))
}

export function snapshotT3ToolRequest(operation: ExecutorT3ToolOperation, request: ExecutorT3ToolRequest,
  routing: ExecutorT3Routing): ExecutorT3Request {
  const input = snapshotT3ToolInput(operation, request)
  requireT3(request.executorId === routing.executorId && request.environmentId === routing.environmentId,
    'T3_DELIVERY_FENCED')
  return decodeExecutorT3Request(encodeExecutorT3Request({ ...input, ...routing, kind: 'request' }))
}

/** Only already-projected original replies enter the tool result serializer. */
export function t3CodingSessionToolResult(reply: ExecutorT3LaneReply, commandId?: string) {
  return boundedCodingSessionToolResult({ content: [{ type: 'text',
    text: JSON.stringify(encodeExecutorT3LaneReply(reply)) }],
  isError: reply.kind !== 'result' }, commandId)
}
