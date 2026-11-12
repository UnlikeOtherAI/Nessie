import { prepareBoardResearchAttemptCandidates } from './board-research-attempt-authority.js'
import { personalInferenceAuthorityIsUnavailable } from '@nessie/team-admin'
import { preparePersonalInferenceAttemptCandidates, lockPreparedPersonalInferenceAttempt } from './personal-inference-attempt-preparation.js'
import { authorizePersonalInferenceAttemptAdmission } from './personal-inference-attempt-admission.js'
import type { PrismaClient } from '@prisma/client'
import type { NessieConfig } from '@nessie/config'
import type { EncryptionKeyRingInput, HumanAuthorityAdmission } from '@nessie/runtime'
import {
  LocalInferenceAttemptControlSchema, LocalInferenceAttemptPollSchema, LocalInferenceAttemptResultReceiptSchema,
  LocalInferenceResourceSyncSchema, LocalInferenceTerminationSchema, type LocalInferenceSocketRequestKind,
  type LocalInferenceSignedEnvelope,
} from '@nessie/schemas'

import { LocalInferenceHeartbeatSchema } from '../contracts/local-inference.js'
import { controlLocalInferenceAttempt } from './local-inference-attempt-control.js'
import { pollLocalInferenceAttempt } from './local-inference-attempt-poll.js'
import { preflightLocalInferenceResult, recordLocalInferenceResult } from './local-inference-attempt-result.js'
import {
  authorizeLocalInferenceDaemon, executorLocalInferenceDaemonStillAuthorized,
  refreshLocalInferenceDaemonAuthorization, type LocalInferenceDaemonAuthorization,
} from './local-inference-daemon-auth.js'
import { recordLocalInferenceHeartbeat, settleLocalInferenceTermination } from './local-inference-daemon-messages.js'
import { prepareLocalInferenceEnrollment, consumeLocalInferenceEnrollment,
  type PreparedLocalInferenceEnrollment } from './local-inference-enrollment.js'
import { attachLocalInferenceResource } from './local-inference-resource.js'

export type LocalInferencePublicationReceipt = {
  outcome: 'resource_attached' | 'inventory_recorded' | 'resource_attachment_refused'
    | 'enrollment_authority_denied' | 'enrollment_authority_unavailable'
  resourceId?: string
  sequence: number
}

/** What one verified request on a host socket may read and change. */
export type LocalInferenceDaemonRequestContext = {
  authorization: LocalInferenceDaemonAuthorization
  config?: NessieConfig
  humanAuthority?: HumanAuthorityAdmission
  envelope?: LocalInferenceSignedEnvelope
  encryptionKeyRing: EncryptionKeyRingInput
  prisma: PrismaClient
  resourceId: () => string | null
  setResourceId: (resourceId: string) => void
  /** The attempt is now live on this connection: frames for it may be relayed. */
  track: (attempt: { attemptId: string; deadlineAt: string; dispatchFence: number }) => void
  /** The attempt is no longer live: its frames are dropped from here on. */
  untrack: (attemptId: string) => void
  publicationReceipt?: (receipt: LocalInferencePublicationReceipt) => void
}

export type LocalInferenceDaemonAnswer =
  | { data: unknown }
  | { code: string; status: number; close?: true }

const refused = (code: string, status: number): LocalInferenceDaemonAnswer => ({ code, status })
const INVALID = refused('VALIDATION_ERROR', 400)
const FENCED = refused('LOCAL_ATTEMPT_FENCED', 409)

/**
 * Every write a host makes over its socket, each in its own transaction that
 * rechecks the executor fence. The signature and sequence were verified in
 * memory before this runs; only the heartbeat keeps a durable sequence.
 */
export const answerLocalInferenceDaemonRequest = async (
  context: LocalInferenceDaemonRequestContext,
  kind: LocalInferenceSocketRequestKind,
  body: unknown,
  sequence: number,
): Promise<LocalInferenceDaemonAnswer> => {
  let authorization = context.authorization
  const { prisma } = context
  if (authorization.personalAuthority?.kind === 'personal_receipt'
    && kind !== 'result' && kind !== 'termination') return FENCED
  if (authorization.host.role === 'chatgpt' && (kind === 'result' || kind === 'termination')) {
    if (!context.config || !context.envelope) return FENCED
    const original = await authorizeLocalInferenceDaemon(prisma, context.envelope, { config: context.config,
      receipt: { purpose: kind, body, encryptionKeyRing: context.encryptionKeyRing } })
    if (!original || original.personalAuthority?.kind !== 'personal_receipt') return FENCED
    authorization = original
  }
  if (authorization.host.role === 'chatgpt' && kind !== 'result' && kind !== 'termination') {
    if (!context.config || !context.envelope) return FENCED
    const fresh = await refreshLocalInferenceDaemonAuthorization(prisma, authorization, context)
    if (!fresh) return FENCED
    authorization = fresh
  }
  const hostId = authorization.host.id
  let enrollment: PreparedLocalInferenceEnrollment | undefined
  if ((kind === 'resource' || kind === 'heartbeat') && context.config
    && authorization.host.role === 'local_weights' && authorization.host.transport === 'executor') {
    try {
      enrollment = await prepareLocalInferenceEnrollment(prisma, authorization, context.config, context.humanAuthority)
    } catch (error) {
      const unavailable = personalInferenceAuthorityIsUnavailable(error)
      context.publicationReceipt?.({ outcome: unavailable ? 'enrollment_authority_unavailable'
        : 'enrollment_authority_denied', sequence })
      return refused('LOCAL_RESOURCE_UNAVAILABLE', unavailable ? 503 : 409)
    }
  }
  const stillAuthorized = (tx: Parameters<typeof executorLocalInferenceDaemonStillAuthorized>[0]) => (
    executorLocalInferenceDaemonStillAuthorized(tx, authorization,
      kind === 'result' || kind === 'termination' ? kind : undefined).then(async allowed => allowed
        && (!enrollment || kind === 'resource' || await consumeLocalInferenceEnrollment(tx, enrollment, authorization.host)))
  )
  if (kind === 'claim') {
    const poll = LocalInferenceAttemptPollSchema.safeParse(body)
    if (!poll.success) return INVALID
    const preparations = authorization.host.role === 'chatgpt' ? await preparePersonalInferenceAttemptCandidates(prisma, {
      hostId, requestId: poll.data.requestId, config: context.config,
        humanAuthority: context.humanAuthority }) : new Map()
    const boardResearch = await prepareBoardResearchAttemptCandidates(prisma, { hostId,
      requestId: poll.data.requestId, humanAuthority: context.humanAuthority })
    const attempt = await prisma.$transaction(async (tx) => {
      for (const prepared of preparations.values()) await lockPreparedPersonalInferenceAttempt(tx, prepared)
      if (!await stillAuthorized(tx)) return null
      return pollLocalInferenceAttempt(tx, {
        encryptionKeyRing: context.encryptionKeyRing, hostId, hostEpoch: authorization.host.connectionEpoch,
        requestId: poll.data.requestId, boardResearch,
        inferenceSource: poll.data.inferenceSource,
        authorizePersonalAttempt: attemptId => authorizePersonalInferenceAttemptAdmission(tx, {
          attemptId, hostId, prepared: preparations.get(attemptId), purpose: 'claim', config: context.config, prisma,
        }),
      })
    })
    const request = attempt?.request as { attemptId?: unknown; deadlineAt?: unknown } | undefined
    if (attempt?.dispatchFence && typeof request?.attemptId === 'string' && typeof request.deadlineAt === 'string') {
      context.track({
        attemptId: request.attemptId, deadlineAt: request.deadlineAt, dispatchFence: attempt.dispatchFence,
      })
    }
    return { data: {
      admission: attempt?.admission ?? null, attempt: attempt?.request ?? null,
      dispatchFence: attempt?.dispatchFence ?? null,
    } }
  }
  if (kind === 'accept') {
    const control = LocalInferenceAttemptControlSchema.safeParse(body)
    if (!control.success) return INVALID
    const preparations = authorization.host.role === 'chatgpt' ? await preparePersonalInferenceAttemptCandidates(prisma, {
      hostId, attemptId: control.data.attemptId, config: context.config,
        humanAuthority: context.humanAuthority }) : new Map()
    const boardResearch = await prepareBoardResearchAttemptCandidates(prisma, { hostId,
      attemptId: control.data.attemptId, humanAuthority: context.humanAuthority })
    const state = await prisma.$transaction(async (tx) => {
      for (const prepared of preparations.values()) await lockPreparedPersonalInferenceAttempt(tx, prepared)
      return controlLocalInferenceAttempt({
      attemptId: control.data.attemptId, dispatchFence: control.data.dispatchFence, hostId,
      hostEpoch: authorization.host.connectionEpoch,
      stillAuthorized: () => stillAuthorized(tx), tx, boardResearch,
      requiresPersonalAuthority: authorization.host.role === 'chatgpt',
      authorizePersonalAttempt: () => authorizePersonalInferenceAttemptAdmission(tx, {
        attemptId: control.data.attemptId, hostId, prepared: preparations.get(control.data.attemptId), purpose: 'control', config: context.config, prisma,
      }),
    }) })
    if (state !== 'active') context.untrack(control.data.attemptId)
    return { data: { state } }
  }
  if (kind === 'result') {
    const receipt = LocalInferenceAttemptResultReceiptSchema.safeParse(body)
    if (!receipt.success) return INVALID
    const preflight = preflightLocalInferenceResult(receipt.data)
    if (preflight === 'remote') return refused('LOCAL_MODEL_REMOTE', 409)
    if (preflight === 'too_large') return refused('LOCAL_RESULT_TOO_LARGE', 400)
    const accepted = await prisma.$transaction((tx) => recordLocalInferenceResult(tx, {
      encryptionKeyRing: context.encryptionKeyRing, hostId, receipt: receipt.data,
      resourceId: context.resourceId(), stillAuthorized: () => stillAuthorized(tx),
      ...(authorization.personalAuthority?.kind === 'personal_receipt'
        ? { personalReceiptScope: authorization.personalAuthority.scope } : {}),
    }))
    context.untrack(receipt.data.attemptId)
    return accepted ? { data: { acknowledged: true } } : FENCED
  }
  if (kind === 'termination') {
    const termination = LocalInferenceTerminationSchema.safeParse(body)
    if (!termination.success) return INVALID
    const settled = await prisma.$transaction(async (tx) => await stillAuthorized(tx)
      && settleLocalInferenceTermination(tx, { hostId, termination: termination.data,
        ...(authorization.personalAuthority?.kind === 'personal_receipt'
          ? { personalReceiptScope: authorization.personalAuthority.scope } : {}),
      }))
    return settled ? { data: { acknowledged: true } } : refused('LOCAL_RESOURCE_FENCED', 409)
  }
  if (kind === 'heartbeat') {
    const heartbeat = LocalInferenceHeartbeatSchema.safeParse(body)
    if (!heartbeat.success) return INVALID
    const recorded = await recordLocalInferenceHeartbeat(prisma, {
      authorization, heartbeat: heartbeat.data, sequence, stillAuthorized,
    })
    if (recorded === 'replay') return refused('LOCAL_HOST_REPLAY', 409)
    // A host whose authority lapsed keeps nothing on this socket: it reconnects or is repaired.
    if (recorded === 'fenced') return { close: true, code: 'LOCAL_HOST_UNAVAILABLE', status: 404 }
    context.publicationReceipt?.({ outcome: 'inventory_recorded', resourceId: context.resourceId() ?? undefined, sequence })
    return { data: { serverTime: new Date().toISOString() } }
  }
  const resource = LocalInferenceResourceSyncSchema.safeParse(body)
  if (!resource.success) return INVALID
  const control = await prisma.$transaction(async (tx) => {
    if (!await stillAuthorized(tx)) return null
    return attachLocalInferenceResource(tx, { ...resource.data, host: authorization.host, enrollment })
  })
  if (!control) {
    context.publicationReceipt?.({ outcome: 'resource_attachment_refused', sequence })
    return refused('LOCAL_RESOURCE_UNAVAILABLE', 409)
  }
  context.publicationReceipt?.({ outcome: 'resource_attached', resourceId: control.resourceId, sequence })
  context.setResourceId(control.resourceId)
  return { data: control }
}
