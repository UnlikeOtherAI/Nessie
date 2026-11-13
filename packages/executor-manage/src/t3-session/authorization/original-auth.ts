import * as Schema from 'effect/Schema'
import { randomUUID } from 'node:crypto'
import {
  AuthAccessTokenResult, AuthSessionState, AuthTokenExchangeRequest, AuthWebSocketTicketResult,
  EnvironmentAuthInvalidError, EnvironmentInternalError, EnvironmentRequestInvalidError,
} from '@nessie/t3-session-source/contracts'
import { T3EnvironmentError } from './errors.js'

const exchange = Schema.toCodecJson(AuthTokenExchangeRequest)
const token = Schema.toCodecJson(AuthAccessTokenResult)
const session = Schema.toCodecJson(AuthSessionState)
const ticket = Schema.toCodecJson(AuthWebSocketTicketResult)

export const decodeT3TokenExchange = Schema.decodeUnknownSync(exchange)
export const encodeT3AccessToken = (wire: typeof token.Encoded) =>
  Schema.encodeSync(token)(Schema.decodeUnknownSync(token)(wire))
export const encodeT3AuthSession = (wire: typeof session.Encoded) =>
  Schema.encodeSync(session)(Schema.decodeUnknownSync(session)(wire))
export const encodeT3SocketTicket = (wire: typeof ticket.Encoded) =>
  Schema.encodeSync(ticket)(Schema.decodeUnknownSync(ticket)(wire))

/** Explicit permissions prevent the original client's legacy scope expansion. */
export const t3CredentialPermissions = (access: string) => access === 'execute'
  ? ['orchestration:read', 'orchestration:operate'] as const : ['orchestration:read'] as const

export const t3AuthDescriptor = {
  policy: 'remote-reachable', bootstrapMethods: ['one-time-token'],
  sessionMethods: ['bearer-access-token', 'dpop-access-token'], sessionCookieName: 'nessie_t3',
  serverUpdateScope: 'environment:maintain',
} as const

export const unauthenticatedT3Session = () => encodeT3AuthSession({ authenticated: false, auth: t3AuthDescriptor })

/** Original typed failures; temporary authority outages never become credential revocation. */
export const t3AuthFailure = (error: unknown) => {
  const traceId = randomUUID()
  if (error instanceof T3EnvironmentError && (error.code === 'T3_ENVIRONMENT_SCOPE_DENIED'
    || error.code === 'T3_ENVIRONMENT_REQUEST_INVALID')) {
    return { status: 400, body: Schema.encodeSync(Schema.toCodecJson(EnvironmentRequestInvalidError))(
      new EnvironmentRequestInvalidError({ code: 'invalid_request', reason: error.code === 'T3_ENVIRONMENT_SCOPE_DENIED'
        ? 'scope_not_granted' : 'invalid_command', traceId })) }
  }
  if (error instanceof T3EnvironmentError && !error.code.endsWith('_UNBOUND')
    && !['T3_ENVIRONMENT_AUTHORITY_UNAVAILABLE', 'T3_ENVIRONMENT_OFFLINE',
      'T3_ENVIRONMENT_SOURCE_UNAVAILABLE', 'T3_ENVIRONMENT_SOURCE_CONFLICT',
      'T3_ENVIRONMENT_CAPTURE_INCOMPLETE'].includes(error.code)) {
    return { status: 401, body: Schema.encodeSync(Schema.toCodecJson(EnvironmentAuthInvalidError))(
      new EnvironmentAuthInvalidError({ code: 'auth_invalid', reason: 'invalid_credential', traceId })) }
  }
  return { status: 500, body: Schema.encodeSync(Schema.toCodecJson(EnvironmentInternalError))(
    new EnvironmentInternalError({ code: 'internal_error', reason: 'internal_error', traceId })) }
}
