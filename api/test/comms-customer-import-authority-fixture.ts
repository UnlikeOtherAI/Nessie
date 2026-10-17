import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { readUoaTeamName } from '@nessie/team-admin'
import type { PrismaClient, CommsCrmProvider } from '@prisma/client'
import { resolveLiveEntitlementDecision, UoaEntitlementAuthorizationError,
  type ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import { OrganizationIdSchema, TeamIdSchema, type AuthorizedActionContext } from '@nessie/schemas'

type Role = 'owner' | 'admin' | 'member'
type PersonAuthority = { organizationRole: Role; teamRoles: Record<string, Role>; available: boolean }

/** Bound provider fixtures own stable attribution only; admission reads the real UOA parser. */
export const seedCustomerProviderAuthority = async (prisma: PrismaClient) => {
  const externalOrgId = `provider-org-${randomUUID()}`
  const organization = await prisma.organization.create({ data: { name: null, externalOrgId } })
  const people = new Map<string, { subject: string; authority: PersonAuthority }>()
  const cleanup = async () => {
    await prisma.organization.deleteMany({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: { in: [...people.keys()] } } })
  }
  try {
    const createTeam = async () => {
      const project = await prisma.project.create({ data: { organizationId: organization.id, name: null } })
      const team = await prisma.team.create({ data: { projectId: project.id, name: null,
        externalOrgId, externalTeamId: `provider-team-${randomUUID()}` } })
      await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
      return team
    }
    const team = await createTeam()
    const otherTeam = await createTeam()
    const key = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
      .export({ format: 'pem', type: 'pkcs1' }).toString()
    let reads = 0
    const teamLabels = new Map<string, string | null>([[team.externalTeamId!, null], [otherTeam.externalTeamId!, null]])
    const entitlementDeps: ResolveLiveEntitlementsDeps = {
      uoaConfigured: true,
      settings: { authBaseUrl: 'https://uoa.example.test', clientSecret: 'provider-fixture-secret',
        configUrl: 'https://nessie.example.test/config', kid: 'provider-fixture', privateKeyPem: key,
        sourceDomain: 'nessie.example.test' },
      resolveHost: async () => ['8.8.8.8'],
      fetchImpl: async (url, init) => {
        const path = new URL(String(url)).pathname
        const assertion = new Headers(init?.headers).get('X-UOA-Subject-Assertion')
        assert.ok(assertion, 'current provider access uses the canonical signed UOA request')
        const claims = JSON.parse(Buffer.from(assertion.split('.')[1]!, 'base64url').toString())
        assert.equal(claims.active.orgId, externalOrgId)
        const person = [...people.values()].find(value => value.subject === claims.sub)
        assert.ok(person, 'only a seeded stable subject may ask the authority')
        reads++
        if (!person.authority.available) return new Response('', { status: 503 })
        if (path !== '/org/me') {
          const selected = [team, otherTeam].find(value =>
            path === `/org/organisations/${externalOrgId}/teams/${value.externalTeamId}`)
          assert.ok(selected, `Unexpected UOA provider fixture path: ${path}`)
          if (!person.authority.teamRoles[selected.externalTeamId!]) return new Response('', { status: 403 })
          return Response.json({ id: selected.externalTeamId, name: teamLabels.get(selected.externalTeamId!) })
        }
        return Response.json({ org: { org_id: externalOrgId, org_role: person.authority.organizationRole,
          teams: Object.keys(person.authority.teamRoles), team_roles: person.authority.teamRoles } })
      },
    }
    const createPerson = async (organizationRole: Role = 'member', teamRole: Role = 'member') => {
      const id = randomUUID()
      const subject = `provider-subject-${randomUUID()}`
      await prisma.user.create({ data: { id, uoaSub: subject } })
      people.set(id, { subject, authority: { organizationRole, available: true,
        teamRoles: { [team.externalTeamId!]: teamRole, [otherTeam.externalTeamId!]: 'member' } } })
      await prisma.organizationPrincipal.create({
        data: { organizationId: organization.id, userId: id, uoaSub: subject },
      })
      await prisma.productAccountLink.create({ data: { organizationId: organization.id, userId: id,
        productSlug: 'nessie', status: 'linked', uoaSub: subject, uoaTokenVersion: 1,
        activeOrgId: externalOrgId, activeTeamId: otherTeam.externalTeamId } })
      return { id, subject, authority: people.get(id)!.authority }
    }
    const readActor = async (userId: string, selectedTeam = team): Promise<AuthorizedActionContext> => {
      const person = people.get(userId)
      assert.ok(person)
      const identity = { subject: person.subject, organizationId: externalOrgId,
        teamId: selectedTeam.externalTeamId!, tokenVersion: 1 }
      const decision = await resolveLiveEntitlementDecision(prisma, {
        organizationId: organization.id, userId, uoaIdentity: identity,
      }, entitlementDeps)
      if (decision.status !== 'allowed') throw new UoaEntitlementAuthorizationError(decision.status)
      assert.equal(decision.entitlements.kind, 'uoa')
      if (decision.entitlements.kind !== 'uoa') throw new Error('Bound provider fixture received local authority')
      return { actor: { actorId: userId, actorType: 'user', roles: [decision.entitlements.organizationRole] },
        tenant: { organizationId: OrganizationIdSchema.parse(organization.id),
          teamId: TeamIdSchema.parse(selectedTeam.id) },
        actionContext: { requestId: randomUUID(), uoaIdentity: identity,
          uoaTeamRoles: { ...decision.entitlements.teamRoles } } }
    }
    const readTeamName: typeof readUoaTeamName = (binding, identity) => readUoaTeamName(binding, identity, {
      fetchImpl: entitlementDeps.fetchImpl, resolveHost: entitlementDeps.resolveHost,
    })
    return { organization, team, otherTeam, createPerson, readActor, cleanup, entitlementDeps,
      readTeamName, teamLabels, reads: () => reads }
  } catch (error) {
    await cleanup()
    throw error
  }
}

/** A provider sign-in has the same team boundary as sync configuration. */
export const seedCustomerProviderSignin = async (prisma: PrismaClient) => {
  const standing = await seedCustomerProviderAuthority(prisma)
  try {
    const manager = await standing.createPerson('admin')
    const responder = await standing.createPerson('member', 'owner')
    const outsider = await standing.createPerson()
    outsider.authority.teamRoles = { [standing.otherTeam.externalTeamId!]: 'member' }
    return { organizationId: standing.organization.id, manager, responder, outsider,
      teamA: standing.team.id, teamB: standing.otherTeam.id, standing, cleanup: standing.cleanup,
      authority: (teamId: string, provider: CommsCrmProvider) => prisma.commsCrmAuthority.create({ data: {
        organizationId: standing.organization.id, teamId, provider,
        externalOrgId: standing.organization.externalOrgId,
        externalTeamId: teamId === standing.team.id ? standing.team.externalTeamId : standing.otherTeam.externalTeamId,
        connectionRef: 'fixture-opaque-ref', objectType: 'person', displayNameAttribute: 'name', emailAttribute: 'email',
      } }),
    }
  } catch (error) {
    await standing.cleanup()
    throw error
  }
}
