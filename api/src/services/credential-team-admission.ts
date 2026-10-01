import { createHash, randomUUID } from 'node:crypto'

import { createAuthControlAdmitter, getAuthControl } from '@nessie/db'
import {
  createTeamCredentialAdmitter,
  TeamAdmissionError,
  withoutTeamAuthority,
  type TeamAdmission,
  type TeamAdmissionDependencies,
} from '@nessie/runtime'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { z } from 'zod'

const common = {
  id: z.string().uuid(), organizationId: z.string().uuid(), teamId: z.string().uuid(),
  userId: z.string().uuid(), projectId: z.string().uuid(), tokenVersion: z.number().int().nonnegative(),
  expiresAt: z.coerce.date(),
}
export const AgentCredentialProjectionSchema = z.object({ ...common,
  scopes: z.array(z.enum(['boards_read', 'boards_write', 'documents_read', 'documents_write'])),
}).strict()
export const VoiceCredentialProjectionSchema = z.object({ ...common,
  installationId: z.string().uuid(), sessionId: z.string().uuid(), selectionGeneration: z.string().regex(/^\d+$/),
}).strict()
export type AgentCredentialProjection = z.infer<typeof AgentCredentialProjectionSchema>
export type VoiceCredentialProjection = z.infer<typeof VoiceCredentialProjectionSchema>
type Kind = 'agent_credential' | 'voice_credential'
type Dependencies = Omit<TeamAdmissionDependencies<string>, 'resolveAuthority' | 'confirmLiveAuthority'>
export type CredentialAdmissionDependencies = Dependencies
export type CredentialAdmission<T> = Readonly<{
  authority: TeamAdmission
  actorContext: AuthorizedActionContext
  credential: T
}>

const refused = (): never => {
  throw new TeamAdmissionError('AUTHORITY_REVOKED', 'The original credential is no longer active.')
}

/** Hash-only AUTH admission selects one originally captured credential; it cannot select a Team. */
export const createCredentialTeamAdmission = (kind: Kind, deps: Dependencies = {}) => {
  const prefix = kind === 'agent_credential' ? 'nag1_' : 'nvc1_'
  const probes = createAuthControlAdmitter({ verify: async (proof) => {
    if (typeof proof !== 'string' || !proof.startsWith(prefix) || proof.length > 512) return refused()
    return { kind: 'credential_bearer', issuerId: kind === 'agent_credential'
      ? 'nessie.agent.bearer.v1' : 'nessie.voice.bearer.v1',
    evidenceDigest: createHash('sha256').update(proof).digest('hex'), expiresAt: Date.now() + 30_000 }
  } })
  const admitter = createTeamCredentialAdmitter<string>(kind, { ...deps, resolveAuthority: async (proof) => {
    const probe = await probes.admit(proof)
    return getAuthControl().inspectCredential(probe, { purpose: 'admit_presented', tokenHash: probe.evidenceDigest })
  } })
  return async (proof: string): Promise<CredentialAdmission<AgentCredentialProjection | VoiceCredentialProjection>> =>
    withoutTeamAuthority(async () => {
      const authority = await admitter.authorize(proof)
      const raw = await getAuthControl().inspectCredential(authority.control, { purpose: 'own_credential' })
      const credential = kind === 'agent_credential'
        ? AgentCredentialProjectionSchema.parse(raw) : VoiceCredentialProjectionSchema.parse(raw)
      const scope = authority.scope
      if (credential.id !== scope.authorityRef || credential.userId !== scope.principalId
        || credential.organizationId !== scope.organizationId || credential.teamId !== scope.teamId
        || String(credential.tokenVersion) !== scope.subjectVersion
        || credential.expiresAt.getTime() <= Date.now()) refused()
      // The original proof is checked after the metadata projection as well as
      // before and after the independently fresh UOA membership request.
      const current = await authority.refresh()
      const actorContext = AuthorizedActionContextSchema.parse({
        actor: { actorType: 'user', actorId: credential.userId,
          roles: current.organizationRole ? [current.organizationRole] : [] },
        tenant: { organizationId: credential.organizationId, teamId: credential.teamId,
          projectId: credential.projectId },
        actionContext: { effectiveUserId: credential.userId, requestId: randomUUID(),
          ...(kind === 'agent_credential' ? { agentCredentialId: credential.id }
            : { sessionId: VoiceCredentialProjectionSchema.parse(credential).sessionId }),
          ...(authority.uoaIdentity ? { uoaIdentity: authority.uoaIdentity } : {}),
        },
      })
      return Object.freeze({ authority, actorContext, credential })
    })
}
