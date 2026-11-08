import { generateKeyPairSync } from 'node:crypto'
import { createUoaHumanAdmission, prepareActorHumanAuthority } from '@nessie/runtime'
import { createUoaAssuranceFixture } from './fixtures/uoa-assurance-fixture.js'
import type { createFinanceClientFixture } from './finance-clients-fixture.js'

const settings = { authBaseUrl: 'https://uoa.test', sourceDomain: 'nessie.test',
  configUrl: 'https://nessie.test/config', kid: 'finance-test', clientSecret: 'fixture',
  privateKeyPem: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
    type: 'pkcs8', format: 'pem' }).toString() }
/** Real factory, encrypted custody and signed request boundary; only UOA's HTTP answer is controlled. */
export const createFinanceDraftHumanAuthority = async (f: Awaited<ReturnType<typeof createFinanceClientFixture>>) => {
  const fixture = await createUoaAssuranceFixture(f.state.actor.actionContext.uoaIdentity!, settings)
  const state = { role: 'member', now: null as number | null }
  const admission = createUoaHumanAdmission(f.prisma, fixture.depsFor(url => url.pathname === '/org/assurance/validate'
    ? { ok: true, active: true, assurance_id: 'finance-original', method: 'sso', policy_generation: 1,
        expires_at: new Date(Date.now() + 600_000).toISOString(),
        recheck_by: new Date(Date.now() + 60_000).toISOString() }
    : { org: { org_id: fixture.identity.organizationId, org_role: state.role,
        teams: [f.team.externalTeamId!, f.sibling.externalTeamId!], team_roles: {
          [f.team.externalTeamId!]: 'member', [f.sibling.externalTeamId!]: 'member' } } }),
  () => state.now ?? Date.now())
  const admit = async () => {
    const original = { ...f.state.actor,
      actionContext: { ...f.state.actor.actionContext, uoaIdentity: fixture.identity } }
    const prepared = await prepareActorHumanAuthority(admission, original, { fresh: true })
    if (!prepared.actorContext) throw Error('Finance fixture original authority refused')
    f.state.actor = prepared.actorContext
    return prepared.actorContext
  }
  await admit()
  return { state, admit, identity: fixture.identity, close: fixture.close }
}
