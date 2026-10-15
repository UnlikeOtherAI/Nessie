import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, CrmObject } from '@nessie/schemas'
import { createSuggestionRecord } from '../src/services/comms/crm-message-suggestion-actions.js'
import type { SuggestionCrmService } from '../src/services/comms/crm-message-suggestions.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

const field = (key: string, type: 'text' | 'personal_name' | 'location' | 'email' | 'phone' | 'reference',
  multiple = false) => ({ key, label: key, description: '', type, multiple, required: key === 'name',
  readOnly: false, custom: true, archivable: true, options: [], hasDefault: false })

const schema = (kind: CrmObject['kind'], objectId: string): CrmObject => ({
  kind, objectId, objectType: objectId, teamId: 'team', provider: 'deepcrm',
  nameField: 'name', authorityVersion: 'revision', schemaVersion: 'schema',
  authorityId: 'authority', canConfigure: false,
  fields: objectId === 'person' ? [field('name', 'personal_name'), field('emails', 'email', true),
    field('phones', 'phone', true)] : objectId === 'affiliation' ? [field('name', 'text'),
    field('person', 'reference'), field('business', 'reference')] : objectId === 'location'
    ? [field('name', 'text'), field('address', 'location')] : [field('name', 'text')],
})

dbTest('CRM suggestions create a first-name person with affiliation, a composite address, and update a phone',
  async (t) => {
    const prisma = new PrismaClient()
    const suffix = randomUUID()
    const org = await prisma.organization.create({ data: { name: `Suggestions ${suffix}`,
      externalOrgId: `suggestions-${suffix}` } })
    const project = await prisma.project.create({ data: { organizationId: org.id, name: 'CRM' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Selected',
      externalOrgId: org.externalOrgId, externalTeamId: `team-${suffix}` } })
    const actor: AuthorizedActionContext = { actor: { actorType: 'user', actorId: randomUUID(), roles: ['member'] },
      tenant: { organizationId: org.id, teamId: team.id }, actionContext: { requestId: randomUUID(),
        uoaIdentity: { subject: `suggestion-${suffix}`, organizationId: org.externalOrgId!,
          teamId: team.externalTeamId!, tokenVersion: 1 },
        uoaTeamRoles: { [team.externalTeamId!]: 'member' } } }
    const authority = await prisma.commsCrmAuthority.create({ data: {
      organizationId: org.id, teamId: team.id, provider: 'deepcrm', connectionRef: 'test',
      externalOrgId: org.externalOrgId, externalTeamId: team.externalTeamId,
      profileModel: { version: 1, objects: { person: 'person', business: 'business',
        affiliation: 'affiliation', location: 'location' }, relations: {}, presentations: [] },
    } })
    const conversation = await prisma.commsConversation.create({ data: {
      organizationId: org.id, topic: 'Customer email', state: 'needs_reply',
    } })
    const message = await prisma.commsMessage.create({ data: { conversationId: conversation.id,
      kind: 'inbound', body: 'Jessica, our colleague, will join. Our office is at 10 Oak Road.',
      occurredAt: new Date() } })
    const writes: Array<{ scope: string | undefined; operation: string; values: Record<string, unknown> }> = []
    let nextId = 0
    const crm = {
      schema: async (_actor: unknown, scope: { kind: CrmObject['kind']; objectId?: string }) =>
        schema(scope.kind, scope.objectId ?? 'person'),
      get: async (_actor: unknown, scope: { kind: CrmObject['kind']; objectId?: string }, id: string) => ({
        schema: schema(scope.kind, scope.objectId ?? 'person'),
        record: { id, displayName: 'Casey Morgan', version: 'v4',
          values: { phones: ['+441111111111'] }, redactedKeys: [] },
      }),
      write: async (_actor: unknown, scope: { objectId?: string }, input: { operation: string;
        values: Record<string, unknown> }) => {
        writes.push({ scope: scope.objectId, operation: input.operation, values: input.values })
        return { state: 'done' as const, recordId: `record-${++nextId}` }
      },
    } as unknown as SuggestionCrmService
    const make = (input: { kind: string; displayName: string; values: Record<string, unknown>;
      businessRecordId?: string; companyName?: string; targetRecordId?: string }) =>
      prisma.commsCrmMessageSuggestion.create({ data: { organizationId: org.id, teamId: team.id,
        conversationId: conversation.id, messageId: message.id, candidateKey: randomUUID(),
        sourceKind: 'message', sourceText: message.body, ...input } })
    t.after(async () => {
      await prisma.organization.delete({ where: { id: org.id } })
      await prisma.$disconnect()
    })
    const person = await make({ kind: 'person', displayName: 'Jessica', values: { name: 'Jessica' },
      businessRecordId: 'harbour-1', companyName: 'Harbour Holdings' })
    const createdPerson = await createSuggestionRecord(prisma, crm, actor, person)
    assert.equal(createdPerson.state, 'done')
    assert.equal(createdPerson.row.status, 'created')
    assert.deepEqual(writes[0]?.values.name, { first: 'Jessica' })
    assert.deepEqual(writes[1]?.values.business, { objectId: 'business', recordId: 'harbour-1',
      displayName: 'Harbour Holdings' })
    const address = await make({ kind: 'location', displayName: 'Office',
      values: { address: { line1: '10 Oak Road', city: 'London', country: 'GB' } } })
    const createdAddress = await createSuggestionRecord(prisma, crm, actor, address)
    assert.equal(createdAddress.row.status, 'created')
    assert.deepEqual(writes[2]?.values.address, { line1: '10 Oak Road', city: 'London', country: 'GB' })
    const phone = await make({ kind: 'contact_point', displayName: '+442222222222',
      values: { phone: '+442222222222' }, targetRecordId: 'casey-1' })
    const updatedPhone = await createSuggestionRecord(prisma, crm, actor, phone)
    assert.equal(updatedPhone.row.status, 'created')
    assert.equal(writes[3]?.operation, 'update')
    assert.deepEqual(writes[3]?.values.phones, ['+441111111111', '+442222222222'])
    assert.equal(writes.length, 4)
    assert.equal(authority.teamId, team.id)
  })
