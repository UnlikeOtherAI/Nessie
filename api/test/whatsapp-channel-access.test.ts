import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { commsRouteDeps, withFixture } from './comms-fixture.js'
import { registerCustomerCommsEndpointRoutes } from '../src/routes/customer-comms-endpoints.js'

test('channel access uses the selected-team identity resolver and never falls back to a stored profile',
  () => withFixture(async f => {
    await f.prisma.commsEndpoint.update({ where: { id: f.endpointId }, data: {
      provider: 'whatsapp', mailboxConnectionId: null,
      grants: { create: { userId: f.memberId, role: 'manager', grantedByUserId: f.memberId } },
    } })
    let unavailable = false
    const deps = commsRouteDeps(f, f.memberId)
    deps.personDisplays = {
      invalidateOrganization: () => {},
      resolve: async (prisma, input) => {
        assert.equal(prisma, f.prisma)
        assert.deepEqual(input, { organizationId: f.organizationId, teamId: f.teamId,
          userIds: [f.memberId], identity: undefined })
        if (unavailable) throw new Error('Current people directory is unavailable')
        return [{ userId: f.memberId, subject: 'current-uoa-subject', displayName: 'Current directory name',
          email: null, avatarUrl: null, lifecycle: 'active' }]
      },
    }
    const app = Fastify()
    registerCustomerCommsEndpointRoutes(app, deps)
    try {
      const url = `/api/comms/endpoints/${f.endpointId}/grants`
      const response = await app.inject({ method: 'GET', url })
      assert.equal(response.statusCode, 200, response.body)
      assert.deepEqual(response.json().data.grants,
        [{ userId: f.memberId, role: 'manager', displayName: 'Current directory name' }])
      assert.equal(response.body.includes('Comms member'), false)
      unavailable = true
      const failed = await app.inject({ method: 'GET', url })
      assert.equal(failed.statusCode, 500)
      assert.equal(failed.body.includes('Comms member'), false)
    } finally { await app.close() }
  }))
