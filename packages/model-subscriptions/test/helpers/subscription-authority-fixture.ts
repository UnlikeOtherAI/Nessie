import { randomUUID } from 'node:crypto'
import { createTeamSessionAdmitter, withTeamAuthority, type TeamAuthorityRecord } from '@nessie/runtime'

export const ORG_ID = '2e9c0000-1000-4000-8000-000000000001'
export const TEAM_ID = '2e9c0000-2000-4000-8000-000000000001'
export const USER_ID = '2e9c0000-3000-4000-8000-000000000001'

/** A controlled trusted source feeds the real issuer; the product gets its branded original frame. */
export const withSubscriptionFixtureAuthority = async <T>(
  body: (original: { revoke: () => void }) => T | Promise<T>,
): Promise<T> => {
  let revoked = false
  const source: TeamAuthorityRecord = {
    organizationId: ORG_ID, teamId: TEAM_ID, principalKind: 'user', principalId: USER_ID,
    subjectVersion: '0', authorityKind: 'human_session', authorityRef: randomUUID(), authorityFence: '0',
    evidenceDigest: '0'.repeat(64), externalOrganizationId: null, externalTeamId: null,
    uoaSubject: null, uoaTokenVersion: null, localOrganizationRole: 'admin', localTeamRole: 'member',
    sourceMode: 'interactive', expiresAt: Date.now() + 60_000,
  }
  const issuer = createTeamSessionAdmitter({ uoaConfigured: false,
    resolveAuthority: async (proof: string) => proof === source.authorityRef && !revoked ? source : null })
  return withTeamAuthority(await issuer.authorize(source.authorityRef), () =>
    body({ revoke: () => { revoked = true } }))
}
