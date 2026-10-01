import { AsyncLocalStorage } from 'node:async_hooks'

import { getAuthControl, TeamScopeError, type AdmittedAuthControl } from '@nessie/db'

import { createTeamJobAdmitter, createTeamSessionAdmitter, TeamAuthorityRecordSchema,
  type TeamAdmissionDependencies } from './team-admission.js'
import { freshTeamAuthority, withTeamAuthority, withoutTeamAuthority } from './team-authority-context.js'

/** Only the fixed Remember signature verifier may supply this adapter's service capability. */
export type OriginalLearningCallbackFacts = Readonly<{
  grantId: string
  bindingHash: string
  subject: string
  requestHash: string
  jti: string
  expiresAt: number
}>
type CallbackLifetime = { active: boolean; facts: OriginalLearningCallbackFacts }
const callbacks = new AsyncLocalStorage<CallbackLifetime>()

/** A loaded grant is attribution, never the admission doorway. */
export const assertOriginalLearningCallback = (grantId: string, bindingHash: string, requestHash: string): void => {
  const current = callbacks.getStore()
  if (!current?.active || current.facts.expiresAt <= Date.now()
    || current.facts.grantId !== grantId || current.facts.bindingHash !== bindingHash
    || current.facts.requestHash !== requestHash) throw new TeamScopeError('An original learning callback is required.')
}

export const withOriginalLearningCallback = async <T>(
  serviceProof: AdmittedAuthControl,
  facts: OriginalLearningCallbackFacts,
  body: () => Promise<T>,
  dependencies: Omit<TeamAdmissionDependencies<OriginalLearningCallbackFacts>,
    'resolveAuthority' | 'confirmLiveAuthority'> = {},
): Promise<T> => withoutTeamAuthority(async () => {
  const input = Object.freeze({ ...facts })
  if (serviceProof.kind !== 'remember_source_request' || serviceProof.authorityRef !== input.grantId
    || serviceProof.authorityFence !== input.jti || serviceProof.evidenceDigest !== input.requestHash
    || serviceProof.expiresAt !== input.expiresAt) throw new TeamScopeError('The verified callback proof does not match.')
  const broker = getAuthControl()
  // Cross-replica replay and budget are consumed atomically before any content admission.
  const original = TeamAuthorityRecordSchema.parse(await broker.beginLearningCallback(serviceProof, input))
  const issuerDependencies = { ...dependencies,
    resolveAuthority: async () => broker.inspectLearningCallback(serviceProof, input),
    confirmLiveAuthority: async (
      _proof: OriginalLearningCallbackFacts, _authority: unknown, _identity: unknown,
      _role: unknown, _expires: number, liveProof: AdmittedAuthControl,
    ) => await broker.confirmLearningCallback(liveProof, {
      grantId: input.grantId, jti: input.jti, requestHash: input.requestHash,
    }) === true,
  }
  const issuer = original.authorityKind === 'human_session' ? createTeamSessionAdmitter(issuerDependencies)
    : original.authorityKind === 'job_claim' ? createTeamJobAdmitter(issuerDependencies) : null
  if (!issuer) throw new TeamScopeError('The original learning source kind is unavailable.')
  const authority = await issuer.authorize(input)
  const lifetime = { active: true, facts: input }
  try {
    return await callbacks.run(lifetime, () => withTeamAuthority(authority, async () => {
      await freshTeamAuthority()
      const result = await body()
      await freshTeamAuthority()
      return result
    }))
  } finally { lifetime.active = false }
})
