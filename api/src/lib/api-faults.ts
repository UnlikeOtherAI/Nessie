import { captureNodeFault } from '@nessie/error-reporting/node'
import type { FastifyRequest } from 'fastify'

const observedResponse = Symbol('observedApiResponse')
type ObservedRequest = FastifyRequest & { [observedResponse]?: true }

export const isApiFaultStatus = (statusCode: number): boolean =>
  statusCode >= 500 && statusCode < 600 && statusCode !== 507

export const suppressApiResponseFault = (request: FastifyRequest): void => {
  (request as ObservedRequest)[observedResponse] = true
}

export const captureApiFault = (
  error: unknown,
  phase: string,
  faultCode: string,
  request?: FastifyRequest,
  statusCode?: number,
): void => {
  if (request && statusCode !== undefined) {
    if ((request as ObservedRequest)[observedResponse]) return
    // A deliberate suppression or a rate-limited fault must not be
    // reported again as a synthetic response fault.
    suppressApiResponseFault(request)
  }
  if (statusCode !== undefined && !isApiFaultStatus(statusCode)) return
  captureNodeFault(error, {
    component: 'api',
    phase,
    faultCode,
    routeTemplate: request?.routeOptions?.url,
    statusCode,
  })
}
