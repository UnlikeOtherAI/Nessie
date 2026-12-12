import { requestRecord, routeParams } from '../lib/request-input.js'
import type { FastifyRequest } from 'fastify'
import {
  authenticateT3EnvironmentCredential, createT3CredentialLease, T3EnvironmentError,
  type T3CredentialRequest,
} from '@nessie/executor-manage'
import { resolvePublicOrigin } from '../lib/public-origin.js'
import type { RouteDeps } from './types.js'

/** Actual public HTTP(S) upgrade URL, matching pinned T3's DPoP URL normalization. */
export const t3CredentialRequest = (
  request: FastifyRequest, deps: RouteDeps, socket = false,
): T3CredentialRequest => {
  const routeKey = routeParams(request.params, 'routeKey').routeKey
  const publicOrigin = resolvePublicOrigin(request, deps.config)
  const path = (request.raw.url ?? '').split('?')[0]!
  const base = `/t3/environments/${encodeURIComponent(routeKey)}/`
  if (!path.startsWith(base)) throw new T3EnvironmentError('T3_ENVIRONMENT_PROOF_MISMATCH')
  const query = requestRecord.parse(request.query)
  const proof = socket ? query.dpop : request.headers.dpop
  const authorization = request.headers.authorization?.split(' ')
  const token = socket ? query.wsTicket : authorization?.[1]
  const scheme = socket ? (proof ? 'DPoP' : 'Bearer') : authorization?.[0]
  if (typeof token !== 'string' || !token || (scheme !== 'Bearer' && scheme !== 'DPoP')
    || (proof !== undefined && typeof proof !== 'string') || (!socket && authorization?.length !== 2)) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_CREDENTIAL_INVALID')
  }
  return { routeKey, publicOrigin, publicUrl: `${publicOrigin}${path}`, method: request.method,
    token, scheme, ...(proof ? { proof } : {}), ...(socket ? { socketUse: 'rpc' as const } : {}) }
}

/** T09 composes this crypto/authority lease with T07's actual signed operation binding. */
export const createT3GatewayCredentialIngress = (deps: RouteDeps) => {
  const services = { prisma: deps.prisma, humanAuthority: deps.humanAuthority }
  const admit = async (request: FastifyRequest, signal: AbortSignal, socket: boolean) => {
    const input = t3CredentialRequest(request, deps, socket)
    const principal = await authenticateT3EnvironmentCredential(services, input)
    if (signal.aborted) throw new T3EnvironmentError('T3_ENVIRONMENT_CREDENTIAL_REVOKED')
    return createT3CredentialLease(services, principal, input, signal)
  }
  return {
    http: (request: FastifyRequest, signal: AbortSignal) => admit(request, signal, false),
    rpc: (request: FastifyRequest, signal: AbortSignal) => admit(request, signal, true),
  }
}
