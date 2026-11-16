import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { platformConnectionFixture } from '../../../packages/browser-cloud/test/platform-connection-fixture.js'

import { createUoaHumanAdmission, prepareActorHumanAuthority } from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/schemas'

import { dispatchMailTool } from '../../src/run/mail-tool-dispatch.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { withEmail } from './clients-email-fixture.js'

/*
 * `clients_service_configure` (docs/standards/clients-services.md): the
 * Services section's writer, reached as the live requester inside the run's
 * team, answering a refusal in words rather than failing the run.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const service = {
  name: 'Stav objednávky',
  procedure: 'Find the order for this sender in the shop admin and report its status.',
  fields: [{ name: '注文番号', type: 'text', maxLength: 40 }, { name: 'Datum objednavky', type: 'date', required: false }],
  capability: { kind: 'team_browser', origins: ['https://shop.example.com'] },
  effect: 'read',
  identity: 'sender',
}

databaseTest('the PA lists, saves, pauses and deletes a channel\'s services as the person asking', async () => {
  await withEmail(async (fixture) => {
    const { organizationId, teamId, endpointId } = fixture
    const prisma = platformConnectionFixture(fixture.prisma, fixture)
    await prisma.cloudBrowserConnection.create({ data: { organizationId, scope: 'team', teamId,
      apiKeyRef: `secret_browserbase_${randomUUID()}`, createdByUserId: fixture.memberId } })
    const actor = AuthorizedActionContextSchema.parse({ actor: { actorId: fixture.memberId,
      actorType: 'user', roles: ['admin'] }, tenant: { organizationId, teamId },
      actionContext: { requestId: randomUUID() } })
    const humanAuthorityAdmission = createUoaHumanAdmission(prisma)
    const admitted = await prepareActorHumanAuthority(humanAuthorityAdmission, actor)
    assert.ok(admitted.actorContext)
    const context = { prisma, actorContext: admitted.actorContext, humanAuthorityAdmission,
      channel: { organizationId, teamId } } as BuiltinToolRuntimeContext
    const call = async (args: Record<string, unknown>) => {
      const result = await dispatchMailTool('clients_service_configure', args, context, '{}')
      assert.ok(result)
      return result
    }

    const channels = await call({})
    assert.equal(channels.success, true, channels.output)
    assert.ok(JSON.parse(channels.output).channels.some((channel: { id: string; settingsUrl: string }) =>
      channel.id === endpointId && channel.settingsUrl === `/comms/accounts/${endpointId}`))

    const saved = await call({ endpointId, action: 'save', service })
    assert.equal(saved.success, true, saved.output)
    const output = JSON.parse(saved.output)
    const serviceId = output.changed.serviceId as string
    assert.deepEqual(output.services.map((row: { id: string; approval: string; revision: number }) =>
      [row.id, row.approval, row.revision]), [[serviceId, 'automatic', 0]])

    const paused = await call({ endpointId, action: 'pause', serviceId })
    assert.ok(JSON.parse(paused.output).services[0].pausedAt)
    const renamed = await call({ endpointId, action: 'save', serviceId, service: { ...service, approval: 'ask' } })
    assert.equal(JSON.parse(renamed.output).services[0].revision, 1)

    const missing = await call({ endpointId, action: 'delete', serviceId: randomUUID() })
    assert.equal(missing.success, false, 'a refusal is an answer, not a crash')
    const malformed = await call({ action: 'save', service })
    assert.equal(malformed.success, false, 'changing a service names its channel')
    const deleted = await call({ endpointId, action: 'delete', serviceId })
    assert.equal(deleted.success, true, deleted.output)
    assert.deepEqual(JSON.parse(deleted.output).services, [])
  })
})
