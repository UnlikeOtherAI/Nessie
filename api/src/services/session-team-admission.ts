import { createHash } from 'node:crypto'

import { createAuthControlAdmitter, getAuthControl } from '@nessie/db'
import {
  createTeamSessionAdmitter,
  TeamAdmissionError,
  withoutTeamAuthority,
  type TeamAdmission,
  type TeamAdmissionDependencies,
} from '@nessie/runtime'

import { verifySessionToken, type SessionTokenClaims } from '../auth/session.js'

export type SessionAdmission = Readonly<{ claims: SessionTokenClaims; authority: TeamAdmission }>
type Dependencies = Omit<TeamAdmissionDependencies<string>, 'resolveAuthority' | 'confirmLiveAuthority'>

/** Every use re-verifies the original JWT and exact SID/generation through the fixed AUTH broker. */
export const createSessionTeamAdmission = (authSecret: string, deps: Dependencies = {}) => {
  const probes = createAuthControlAdmitter({ verify: async (proof) => {
    if (typeof proof !== 'string') throw new TeamAdmissionError('AUTHORITY_REVOKED', 'Invalid session proof.')
    const result = verifySessionToken(proof, authSecret)
    if (!result.ok) throw new TeamAdmissionError('AUTHORITY_REVOKED', 'Invalid session proof.')
    const claims = result.claims
    return {
      kind: 'session_probe', issuerId: 'nessie.session.v1',
      principalId: claims.sub, subjectVersion: String(claims.tv),
      organizationId: claims.org, teamId: claims.team,
      authorityRef: claims.sid, authorityFence: claims.sg,
      externalOrganizationId: claims.uoaIdentity?.organizationId ?? null,
      externalTeamId: claims.uoaIdentity?.teamId ?? null,
      uoaSubject: claims.uoaIdentity?.subject ?? null,
      uoaTokenVersion: claims.uoaIdentity?.tokenVersion?.toString() ?? null,
      evidenceDigest: createHash('sha256').update(proof).digest('hex'),
      expiresAt: Math.min(Date.now() + 30_000, claims.exp * 1_000),
    }
  } })
  const admitter = createTeamSessionAdmitter<string>({
    ...deps,
    resolveAuthority: async (proof) => {
      const probe = await probes.admit(proof)
      return getAuthControl().inspectSession(probe, { sessionId: probe.authorityRef })
    },
  })
  return async (proof: string): Promise<SessionAdmission> => withoutTeamAuthority(async () => {
    const result = verifySessionToken(proof, authSecret)
    if (!result.ok) throw new TeamAdmissionError('AUTHORITY_REVOKED', 'Invalid session proof.')
    const authority = await admitter.authorize(proof)
    return Object.freeze({ claims: result.claims, authority })
  })
}
