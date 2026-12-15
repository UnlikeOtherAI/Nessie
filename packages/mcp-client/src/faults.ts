import { isExpectedNoiseError, safeStatusCode } from '@nessie/error-reporting'
import { captureNodeFault } from '@nessie/error-reporting/node'
import { McpAuthError } from './errors.js'

export const isExpectedMcpFailure = (error: unknown): boolean => {
  let current = error
  for (let depth = 0; depth < 4 && current && typeof current === 'object'; depth += 1) {
    if (current instanceof McpAuthError) return true
    const details = current as { status?: unknown; statusCode?: unknown; code?: unknown; cause?: unknown }
    const statusCode = safeStatusCode(details.statusCode) ?? safeStatusCode(details.status)
      ?? safeStatusCode(details.code)
    if (isExpectedNoiseError(current, { statusCode })) return true
    current = details.cause
  }
  return false
}

export const captureMcpFault = (error: unknown, phase: string, faultCode: string): void => {
  if (isExpectedMcpFailure(error)) return
  captureNodeFault(new Error(faultCode), { component: 'mcp-client', phase, faultCode })
}
