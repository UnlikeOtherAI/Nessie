import { createHash } from 'node:crypto'

import { createAuthControlAdmitter, getAuthControl, getDispatchControl } from '@nessie/db'
import { z } from 'zod'

import {
  createTeamJobAdmitter, createTeamSweepAdmitter, TeamAdmissionError, TeamAuthorityRecordSchema,
  type TeamAdmission, type TeamAdmissionDependencies,
} from './team-admission.js'
import { withTeamAuthority } from './team-authority-context.js'

export const WorkerTeamClaimProofSchema = z.object({
  kind: z.enum(['job', 'sweep']), receiptId: z.string().uuid(),
  fence: z.string().regex(/^[0-9a-f]{64}$/), nonce: z.string().regex(/^[0-9a-f]{64}$/),
  workerBootId: z.string().uuid(), workerBootToken: z.string().regex(/^[0-9a-f]{64}$/),
}).strict()
export type WorkerTeamClaimProof = Readonly<z.infer<typeof WorkerTeamClaimProofSchema>>

const parseProof = (opaque: unknown): WorkerTeamClaimProof => {
  const result = WorkerTeamClaimProofSchema.safeParse(opaque)
  if (!result.success) throw new TeamAdmissionError('AUTHORITY_REVOKED', 'The original worker receipt is invalid.')
  return Object.freeze(result.data)
}
const digest = (proof: WorkerTeamClaimProof): string => createHash('sha256').update(proof.nonce).digest('hex')

/**
 * One composition for standalone and embedded workers. Every broker operation
 * is a compiled literal; unsigned claim owner metadata never becomes a scope.
 */
export const createWorkerTeamAuthorityRuntime = (
  options: Pick<TeamAdmissionDependencies<WorkerTeamClaimProof>,
    'settings' | 'uoaConfigured' | 'fetchImpl' | 'resolveHost'> = {},
) => {
  const probes = createAuthControlAdmitter({ verify: async (opaque) => {
    const proof = parseProof(opaque)
    return { kind: 'credential_bearer', issuerId: 'dispatch', evidenceDigest: digest(proof),
      expiresAt: Date.now() + 30_000 }
  } })
  const deps: TeamAdmissionDependencies<WorkerTeamClaimProof> = {
    ...options,
    resolveAuthority: async (proof) => {
      const cap = await probes.admit(proof)
      const result = TeamAuthorityRecordSchema.safeParse(await getAuthControl().resolveJobAuthority(cap, { ...proof }))
      const expectedKind = proof.kind === 'job' ? 'job_claim' : 'sweep_claim'
      if (!result.success || result.data.authorityKind !== expectedKind || result.data.authorityRef !== proof.receiptId
        || result.data.authorityFence !== proof.fence || result.data.evidenceDigest !== digest(proof)) return null
      return result.data
    },
    confirmLiveAuthority: async (proof, _authority, _identity, _role, _expiry, control) => {
      const dispatch = getDispatchControl()
      return proof.kind === 'job'
        ? await dispatch.admitCurrentClaim(control, { ...proof }) === true
        : await dispatch.admitCurrentSweepClaim(control, { ...proof }) === true
    },
  }
  const jobs = createTeamJobAdmitter(deps)
  const sweeps = createTeamSweepAdmitter(deps)
  const authorizeClaim = async (opaque: unknown): Promise<TeamAdmission> => {
    const proof = parseProof(opaque)
    return (proof.kind === 'job' ? jobs : sweeps).authorize(proof)
  }
  return Object.freeze({
    authorizeClaim,
    admitClaim: async (opaque: unknown) => (await authorizeClaim(opaque)).scope,
    runWithClaimAuthority: async <T>(opaque: unknown, body: () => T | Promise<T>): Promise<T> =>
      await withTeamAuthority(await authorizeClaim(opaque), body),
  })
}
