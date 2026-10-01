import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'

import { createTeamCredentialAdmitter, TeamAuthorityRecordSchema } from '@nessie/runtime'
import type { rememberCallbackFixture } from './remember-callback-fixture.js'

/** Offline alternate bearer seed; the existing credential issuer reads only that original binding. */
export const rememberCredentialFixture = async (f: Awaited<ReturnType<typeof rememberCallbackFixture>>,
  kind: 'agent_credential' | 'voice_credential' = 'agent_credential') => {
  const token = randomBytes(32).toString('hex')
  const hash = createHash('sha256').update(token).digest('hex')
  const project = await f.scope(() => f.prisma.project.create({
    data: { organizationId: f.ids.org, name: 'Credential fixture' },
  }))
  const installation = kind === 'voice_credential' ? await f.fixture.voiceInstallation.create({
    data: { organizationId: f.ids.org, userId: f.ids.user, platform: 'ios' },
  }) : null
  const common = { organizationId: f.ids.org, teamId: f.ids.team,
    userId: f.ids.user, projectId: project.id, isolationState: 'active', tokenHash: hash, tokenVersion: 0,
    expiresAt: new Date(Date.now() + 300_000) }
  const credential = installation ? await f.fixture.voiceDeviceCredential.create({
    data: { ...common, installationId: installation.id, sessionId: f.sid },
  }) : await f.fixture.agentAccessCredential.create({
    data: { ...common, label: 'Original isolated bearer', tokenPrefix: token.slice(0, 8), scopes: [] },
  })
  await f.offline.query(`INSERT INTO security.credential_authority_bindings(credential_kind,credential_id,credential_fence,
    principal_id,subject_version,organization_id,team_id,external_org_id,external_team_id,uoa_subject,uoa_token_version,
    provider_id,evidence_digest,expires_at) VALUES($9,$1,'0',$2,0,$3,$4,$5,$6,$7,5,'fixture',$8,
    clock_timestamp()+interval '5 minutes')`, [credential.id,f.ids.user,f.ids.org,f.ids.team,
  f.binding.organizationId,f.binding.teamId,f.prefix,hash,kind])
  const table = kind === 'voice_credential' ? 'voice_device_credentials' : 'agent_access_credentials'
  const issuer = createTeamCredentialAdmitter(kind, { ...f.liveDeps,
    resolveAuthority: async (original: string) => {
      assert.equal(original, token)
      const digest = createHash('sha256').update(original).digest('hex')
      const row = (await f.offline.query(`SELECT jsonb_build_object('organizationId',b.organization_id,'teamId',b.team_id,
        'principalKind','user','principalId',b.principal_id,'subjectVersion',b.subject_version::text,
        'authorityKind',b.credential_kind,'authorityRef',b.credential_id,'authorityFence',b.credential_fence,
        'externalOrganizationId',b.external_org_id,'externalTeamId',b.external_team_id,'uoaSubject',b.uoa_subject,
        'uoaTokenVersion',b.uoa_token_version,'evidenceDigest',b.evidence_digest,'sourceMode','interactive',
        'localOrganizationRole',NULL,'localTeamRole',NULL,'expiresAt',floor(extract(epoch FROM
        LEAST(b.expires_at,c.expires_at))*1000)::bigint) AS authority FROM security.credential_authority_bindings b
        JOIN public.${table} c ON c.id=b.credential_id AND c.token_hash=b.evidence_digest
        WHERE b.credential_kind=$3 AND c.id=$1 AND c.token_hash=$2
        AND c.revoked_at IS NULL AND c.expires_at>clock_timestamp()`, [credential.id,digest,kind])).rows[0]
      return row ? TeamAuthorityRecordSchema.parse(row.authority) : null
    },
  })
  return { credential, installation, table, authority: await issuer.authorize(token) }
}
