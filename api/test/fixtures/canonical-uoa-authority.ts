import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { createUoaHumanAdmission, prepareActorHumanAuthority,
  type PinnedFetch, type UoaAssuranceResolver } from '@nessie/runtime'
import { createLivePersonDisplayResolver } from '@nessie/team-admin'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { createUoaAssuranceFixture } from './uoa-assurance-fixture.js'

type Person = { id: string; name: string; role: 'owner' | 'admin' | 'member'; teamIds?: readonly string[] }

/** Canonical people and actual encrypted originals; local rows are references only. */
export const createCanonicalUoaAuthorityFixture = async (prisma: PrismaClient,
  scope: { externalOrgId: string; teams: readonly { externalTeamId: string; name: string }[] },
  people: readonly Person[], clock: () => number = Date.now) => {
  const pair = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const settings = { authBaseUrl: 'https://uoa.canonical-fixture.example.test', clientSecret: 'isolated-product',
    configUrl: 'https://nessie.canonical-fixture.example.test/config', sourceDomain: 'nessie.canonical-fixture.example.test',
    kid: 'canonical-fixture', privateKeyPem: pair.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString() }
  const canonicalTeams = scope.teams.map(team => ({ ...team }))
  const teamsFor = (person: Person) => canonicalTeams.filter(team =>
    !person.teamIds || person.teamIds.includes(team.externalTeamId))
  const originals = new Map<string, Awaited<ReturnType<typeof createUoaAssuranceFixture>>>()
  try {
    for (const person of people) for (const team of teamsFor(person)) originals.set(`${person.id}:${team.externalTeamId}`, await createUoaAssuranceFixture({
      subject: `uoa-${person.id}`, organizationId: scope.externalOrgId, teamId: team.externalTeamId,
      tokenVersion: 3,
    }, settings))
    const transports = new Map<string, ReturnType<Awaited<ReturnType<typeof createUoaAssuranceFixture>>['depsFor']>>()
    for (const person of people) for (const team of teamsFor(person)) {
      const original = originals.get(`${person.id}:${team.externalTeamId}`)!
      const row = await prisma.uoaAssuranceCredential.findUniqueOrThrow({
        where: { id: original.identity.assuranceCredentialId },
      })
      transports.set(`${original.identity.subject}:${team.externalTeamId}`, original.depsFor(url => {
        if (url.pathname === '/org/assurance/validate') return {
          ok: true, active: true, assurance_id: row.assuranceId, policy_generation: 1, method: 'sso',
          expires_at: row.expiresAt.toISOString(),
          recheck_by: new Date(Math.min(row.expiresAt.getTime(), Date.now() + 60_000)).toISOString(),
        }
        if (url.pathname === '/org/me') return {
          self_identity: { subject: original.identity.subject, display_name: person.name,
            email: null, avatar_image_url: null },
          org: { org_id: scope.externalOrgId, org_role: person.role,
            teams: teamsFor(person).map(value => value.externalTeamId),
            team_roles: Object.fromEntries(teamsFor(person).map(value =>
              [value.externalTeamId, person.role === 'owner' ? 'admin' : person.role])),
            team_directory: teamsFor(person).map(value => ({ orgId: scope.externalOrgId,
              orgName: 'Canonical fixture', teamId: value.externalTeamId, name: value.name })) },
        }
        if (url.pathname === `/org/organisations/${scope.externalOrgId}/teams/${team.externalTeamId}`) {
          return { id: team.externalTeamId, orgId: scope.externalOrgId, name: team.name }
        }
        assert.equal(url.pathname, `/org/organisations/${scope.externalOrgId}/teams/${team.externalTeamId}/members`)
        const requested = url.searchParams.get('subject_ids')?.split(',')
        const members = people.filter(candidate => teamsFor(candidate).some(value =>
          value.externalTeamId === team.externalTeamId) && (!requested || requested.includes(`uoa-${candidate.id}`)))
          .map(candidate => ({ subject: `uoa-${candidate.id}`, orgRole: candidate.role,
            teamRole: candidate.role === 'owner' ? 'admin' : candidate.role,
            status: 'ACTIVE', displayName: candidate.name, email: null }))
        return { ok: true, data: members, total: members.length, meta: { hasMore: false, nextCursor: null } }
      }))
    }
    const assuranceResolver: UoaAssuranceResolver = async identity => {
      const original = [...originals.values()].find(value =>
        value.identity.assuranceCredentialId === identity.assuranceCredentialId)
      assert.ok(original, 'only the named original credential can resolve custody')
      return original.resolver(identity)
    }
    const fetchImpl: PinnedFetch = async (url, init) => {
      const jwt = new Headers(init?.headers).get('x-uoa-subject-assertion')!
      const claims = JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString()) as { sub: string; active: { teamId: string } }
      const transport = transports.get(`${claims.sub}:${claims.active.teamId}`)
      assert.ok(transport, 'only a fixture subject can reach the signed authority boundary')
      return transport.fetchImpl(url, init)
    }
    const deps = { settings, assuranceResolver, fetchImpl, resolveHost: async () => ['93.184.216.34'] }
    const humanAuthority = createUoaHumanAdmission(prisma, deps, clock)
    const prepare = async (actor: AuthorizedActionContext) => {
      const prepared = await prepareActorHumanAuthority(humanAuthority, actor, { fresh: true })
      if (!prepared.actorContext || prepared.decision.status !== 'allowed') return prepared
      const live = prepared.decision.entitlements
      assert.equal(live.kind, 'uoa')
      if (live.kind === 'uoa') {
        prepared.actorContext.actor.roles = [live.organizationRole]
        prepared.actorContext.actionContext.uoaTeamRoles = { ...live.teamRoles }
      }
      return prepared
    }
    return { renameTeam: (externalTeamId: string, name: string) => {
      const team = canonicalTeams.find(candidate => candidate.externalTeamId === externalTeamId)
      assert.ok(team)
      team.name = name
    }, deps, humanAuthority, personDisplays: createLivePersonDisplayResolver(deps), prepare,
      identityFor: (userId: string, externalTeamId: string) => originals.get(`${userId}:${externalTeamId}`)!.identity,
      close: async () => { for (const original of [...originals.values()].reverse()) await original.close() },
    }
  } catch (error) {
    for (const original of [...originals.values()].reverse()) await original.close()
    throw error
  }
}
