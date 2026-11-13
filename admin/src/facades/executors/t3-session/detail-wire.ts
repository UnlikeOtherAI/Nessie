import { z } from 'zod'
import * as Schema from 'effect/Schema'
import { EnvironmentId, ThreadId } from '@nessie/t3-session-source/contracts'
import { RelayEnvironmentConnectResponse } from '@nessie/t3-session-source/contracts/relay'
import type {
  ExecutorSessionDetailResolution, ExecutorT3DetailConnectionResult,
} from '@nessie/schemas/t3-session/detail'

const environmentId = z.string().min(1).transform((value) => EnvironmentId.make(value))
const threadId = z.string().min(1).transform((value) => ThreadId.make(value))
const route = z.object({ executorId: z.string().uuid(), sessionId: z.string().uuid() })
const identity = route.extend({ source: z.literal('t3'), environmentId, threadId,
  physicalRootKey: z.string().min(1).nullable(), captureGeneration: z.string().min(1).nullable() })
const unavailable = z.object({ state: z.literal('unavailable'), identity,
  reason: z.enum(['offline', 'source_conflict', 'source_unavailable', 'capture_incomplete',
    'retained_read_unbound', 'client_unbound', 'gateway_unbound', 'authority_expired']) })
const connectable = z.object({ state: z.literal('connectable'),
  identity: identity.extend({ physicalRootKey: z.string().min(1), captureGeneration: z.string().min(1) }),
  routeKey: z.string().min(1), authorizationExpiresAt: z.string().datetime({ offset: true }),
  credentialScope: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('environment_owner'), environmentId }),
    z.object({ kind: z.literal('thread_read'), environmentId, threadId }),
  ]) })
export const detailResolutionSchema: z.ZodType<ExecutorSessionDetailResolution, z.ZodTypeDef, unknown> = z.union([
  z.object({ state: z.literal('native'), identity: route.extend({ source: z.enum(['codex', 'claude', 'terminal']) }) }),
  unavailable, connectable,
])

const decodeConnection = Schema.decodeUnknownSync(Schema.toCodecJson(RelayEnvironmentConnectResponse))
const connection = z.unknown().transform((input, context) => {
  try { return decodeConnection(input) } catch {
    // Original codec errors can contain the rejected input, including bootstrap material.
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'Invalid T3 connection response' })
    return z.NEVER
  }
})
export const detailConnectionSchema: z.ZodType<ExecutorT3DetailConnectionResult, z.ZodTypeDef, unknown> = z.union([
  unavailable, connectable.extend({ state: z.literal('connected'), connection }),
])
