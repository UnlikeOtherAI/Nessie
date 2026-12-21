import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { UoaAssuranceUnavailableError, type UoaAssuranceResolver } from '@nessie/runtime'
import { SmsNumberSchema } from '@nessie/schemas'
import { UoaRosterUnavailableError } from '@nessie/team-admin'
import { registerAccessCheckRoutes } from '../src/routes/access-check.js'
import { namePersonalNumbers } from '../src/services/comms/sms-number-owners.js'
import { actorContextFor, externalOrgId, externalTeamId, withUoaEnv } from './uoa-organization-members-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('account checks and phone owners ask the API for the original proof and fail closed on its loss', async () => {
  await withUoaEnv(async () => {
    const actor = actorContextFor(['owner'])
    const identity = actor.actionContext.uoaIdentity!
    assert.ok(identity.assuranceCredentialId)
    const lookups: Parameters<UoaAssuranceResolver>[0][] = []
    const uoaAssuranceResolver: UoaAssuranceResolver = async (scope) => {
      lookups.push(scope)
      throw new UoaAssuranceUnavailableError('UOA_ASSURANCE_CUSTODY_INVALID')
    }
    const prisma = {
      organization: { findUniqueOrThrow: async () => ({ externalOrgId }) },
      team: { findFirst: async () => ({ externalOrgId, externalTeamId }) },
    } as unknown as PrismaClient
    const deps = { prisma, uoaAssuranceResolver }
    const app = Fastify()
    registerAccessCheckRoutes(app, {
      ...deps, requireActorContext: () => actor,
      requireUserActor: (context): context is typeof actor & { actor: typeof actor.actor & { actorType: 'user' } } =>
        context.actor.actorType === 'user',
    })
    try {
      for (const url of [
        '/api/v1/identity/accounts/access-check-capability',
        '/api/v1/identity/accounts/malformed/access-check?agentId=00000000-0000-4000-8000-000000000003',
      ]) {
        const response = await app.inject({ url })
        assert.equal(response.statusCode, 503)
        assert.equal(response.json().error.code, 'UOA_AUTHORIZATION_UNAVAILABLE')
        assert.doesNotMatch(response.body, /CUSTODY/)
      }
      assert.equal(lookups.length, 2)
    } finally {
      await app.close()
    }

    const id = actor.tenant.organizationId
    const number = SmsNumberSchema.parse({
      id, name: 'Phone', number: '+447700900001', description: '', revision: 1, country: 'GB',
      businessId: id, businessName: 'Sales', applicationId: id, teamId: actor.tenant.teamId, teamName: 'Team',
      agentId: null, agentName: null, automaticReplies: false, personalOwnerSubject: identity.subject,
      status: 'active', monthlyQuote: null, routingReady: true, registrationReady: true, serviceName: 'Service',
      serviceNumbers: [], smartEncoding: true, validityPeriod: 36000,
      destinations: [], canManage: true, operation: null,
    })
    const directory = { businesses: [], numbers: [number], applications: [], teams: [] }
    await namePersonalNumbers(deps, actor, { ...directory, numbers: [] })
    assert.equal(lookups.length, 2, 'no owner needs no roster read')
    for (const teamId of [undefined, actor.tenant.teamId!]) {
      await assert.rejects(namePersonalNumbers(deps, actor, directory, teamId), UoaRosterUnavailableError)
    }
    assert.equal(lookups.length, 4)
    for (const scope of lookups) {
      assert.equal(scope.assuranceCredentialId, identity.assuranceCredentialId)
      assert.equal(scope.subject, identity.subject)
      assert.equal(scope.tokenVersion, identity.tokenVersion)
      assert.equal(scope.organizationId, externalOrgId)
      assert.equal(scope.teamId, externalTeamId)
    }
  })
})
