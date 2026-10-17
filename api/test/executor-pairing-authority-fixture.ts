import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import type { ExecutorPairingAuthorityDeps } from '../src/services/executor-pairing-identity.js'
import { withUoaRosterEnvironment } from './support/uoa-session-context-fixture.js'

/** Real bound references; only the signed UOA transport supplies current membership and labels. */
export const withPairingAuthorityFixture = async (run: (f: PairingAuthorityFixture) => Promise<void>) =>
  withUoaRosterEnvironment(async () => {
    const prisma = new PrismaClient()
    const organizationId = randomUUID()
    const userId = randomUUID()
    const subject = `pairing-subject-${randomUUID()}`
    const externalOrgId = `pairing-org-${randomUUID()}`
    const externalA = `pairing-team-a-${randomUUID()}`
    const externalB = `pairing-team-b-${randomUUID()}`
    await prisma.organization.create({ data: { id: organizationId, externalOrgId, name: null } })
    await prisma.user.create({ data: { id: userId, uoaSub: subject } })
    await prisma.organizationPrincipal.create({ data: { organizationId, userId, uoaSub: subject } })
    await prisma.productAccountLink.create({ data: {
      organizationId, userId, productSlug: 'nessie', status: 'linked', uoaSub: subject, uoaTokenVersion: 1,
      activeOrgId: externalOrgId, activeTeamId: externalA,
    } })
    const team = async (externalTeamId: string) => {
      const anchor = await prisma.project.create({ data: { organizationId, name: null } })
      const row = await prisma.team.create({ data: {
        projectId: anchor.id, externalOrgId, externalTeamId, name: null,
      } })
      await prisma.project.update({ where: { id: anchor.id }, data: { teamId: row.id } })
      return row
    }
    const [teamA, teamB] = await Promise.all([team(externalA), team(externalB)])
    const identity = { subject, tokenVersion: 1, organizationId: externalOrgId, teamId: externalA }
    const actor = AuthorizedActionContextSchema.parse({
      actor: { actorId: userId, actorType: 'user', roles: ['owner'] },
      tenant: { organizationId, teamId: teamB.id },
      actionContext: { requestId: randomUUID(), uoaIdentity: identity },
    })
    const state = {
      allowed: [externalB], upstreamStatus: 200, label: null as string | null,
      reads: 0, malformed: false, orgRole: 'owner', responseOrgId: externalOrgId,
    }
    const authority: ExecutorPairingAuthorityDeps = {
      resolveHost: async () => ['8.8.8.8'],
      fetchImpl: async (url, init) => {
        assert.equal(new URL(String(url)).pathname, '/org/me')
        const assertion = new Headers(init?.headers).get('X-UOA-Subject-Assertion')
        assert.ok(assertion)
        const claims = JSON.parse(Buffer.from(assertion.split('.')[1]!, 'base64url').toString())
        assert.equal(claims.sub, subject)
        state.reads++
        if (state.upstreamStatus !== 200) return new Response('', { status: state.upstreamStatus })
        if (state.malformed) return Response.json({})
        return Response.json({ org: {
          org_id: state.responseOrgId, org_role: state.orgRole, teams: state.allowed,
          team_directory: [
            { orgId: externalOrgId, teamId: externalA, name: 'Other current team', orgName: 'Current org' },
            { orgId: externalOrgId, teamId: externalB, name: state.label, orgName: 'Current org' },
          ],
        } })
      },
    }
    try {
      await run({ prisma, organizationId, userId, externalOrgId, externalA, externalB,
        teamA, teamB, actor, identity, state, authority })
    } finally {
      await prisma.organization.delete({ where: { id: organizationId } })
      await prisma.user.delete({ where: { id: userId } })
      await prisma.$disconnect()
    }
  })

type PairingAuthorityFixture = {
  prisma: PrismaClient
  organizationId: string
  userId: string
  externalOrgId: string
  externalA: string
  externalB: string
  teamA: { id: string; projectId: string }
  teamB: { id: string; projectId: string }
  actor: ReturnType<typeof AuthorizedActionContextSchema.parse>
  identity: { subject: string; tokenVersion: number; organizationId: string; teamId: string }
  state: { allowed: string[]; upstreamStatus: number; label: string | null; reads: number;
    malformed: boolean; orgRole: string; responseOrgId: string }
  authority: ExecutorPairingAuthorityDeps
}
