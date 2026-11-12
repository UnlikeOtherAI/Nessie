import { hashJsonValue } from '@nessie/runtime'
import type { ExecutedToolResult } from './tool-batch.js'

/** Dispatch's normalized name and canonical arguments bind every replay seam. */
export const toolOperationIdentity = (name: string, args: Record<string, unknown>,
  normalize: (name: string) => string = name => name): string => hashJsonValue({
  name: normalize(name), arguments: args,
})

export const toolOperationCollision = (toolName: string, toolCallId: string): ExecutedToolResult => ({
  operationIdentityConflict: true,
  correctable: true,
  inputSummary: `${toolName} (tool-call id collision)`,
  output: 'This tool-call id already identifies another operation, or its original arguments cannot be verified. '
    + 'The calls cannot be told apart. This call has NOT been executed. Check the original outcome before '
    + 'using a distinct tool-call id for a new operation.',
  success: false, toolCallId, toolName,
})
