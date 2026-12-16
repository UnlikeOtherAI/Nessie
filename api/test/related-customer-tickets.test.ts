import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { Prisma } from '@prisma/client'
import { encodeCompositeEntityId } from '@nessie/schemas'

import { customerTicketsReader } from '../src/services/entity-related-readers.js'
import { servicesFor, walkGroup, type WalkedPage } from './related-entities-support.js'
import {
  createTicket, seedLinkedTicketsWorld, teardownLinkedTicketsWorld, type LinkedTicketsWorld, type Person,
} from './task-document-links-tickets-support.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

/**
 * A customer's tickets: the tickets made from the Clients conversations of the
 * contacts linked to a CRM record
 * (docs/plans/2026-12-09-nessie-ontology/step3-related-sweep.md; CL-R1 to R3).
 * The read admits the conversation (the person's Clients scope) and the ticket
 * (what the person may open) inside one query, before ordering and the limit.
 */

const BASE = Date.UTC(2026, 11, 2, 9)
const RECORD = 'crm-record-1'

type Customer = Awaited<ReturnType<typeof seedCustomer>>

const seedCustomer = async (world: LinkedTicketsWorld) => {
  const { prisma, organizationId, teams, users } = world
  await prisma.teamMember.createMany({ data: [
    { teamId: teams.a, userId: users.ada, role: 'member' }, { teamId: teams.a, userId: users.pam, role: 'member' },
    { teamId: teams.a, userId: users.owen, role: 'member' }, { teamId: teams.b, userId: users.dev, role: 'member' },
    { teamId: teams.b, userId: users.owen, role: 'member' },
  ] })
  const side = async (team: 'a' | 'b') => {
    const teamId = teams[team]
    const authority = await prisma.commsCrmAuthority.create({ data: {
      organizationId, teamId, provider: 'deepcrm', connectionRef: `deepcrm-${team}` } })
    const contact = await prisma.commsContact.create({ data: { organizationId, teamId } })
    await prisma.commsContactRecordLink.create({ data: { contactId: contact.id, authorityId: authority.id,
      recordType: 'person', providerRecordId: RECORD, source: 'manual' } })
    const identity = await prisma.commsContactIdentity.create({ data: { organizationId, teamId, contactId: contact.id,
      provider: 'email', senderKey: `customer-${team}-${randomUUID().slice(0, 6)}@example.test`,
      firstSeenAt: new Date(BASE), lastSeenAt: new Date(BASE) } })
    const endpoint = (audience: 'team' | 'personal', owner?: Person) => prisma.commsEndpoint.create({ data: {
      organizationId, teamId, provider: 'email', audience, externalAccountId: `acct-${randomUUID()}`,
      label: `${audience} inbox`, address: `${audience}-${randomUUID().slice(0, 6)}@clients.test`,
      ...(owner ? { personalOwnerUserId: users[owner], grantRequired: true } : {}) } })
    return { teamId, contact, identity, endpoint }
  }
  return { a: await side('a'), b: await side('b') }
}

/** A conversation on the given endpoints, reaching the customer, with the tickets made from it. */
const conversation = async (
  world: LinkedTicketsWorld, side: Customer['a'], endpointIds: string[], tickets: string[], minute: number,
) => {
  const { prisma, organizationId } = world
  const row = await prisma.commsConversation.create({ data: { organizationId, topic: `Topic ${minute}` } })
  for (const endpointId of endpointIds) {
    const stream = await prisma.commsStream.create({ data: { endpointId, externalStreamId: randomUUID(),
      customerAddress: 'customer@example.test', identityId: side.identity.id } })
    await prisma.commsConversationStream.create({ data: { conversationId: row.id, streamId: stream.id } })
  }
  for (const [index, taskId] of tickets.entries()) {
    await prisma.commsConversationTicket.create({ data: { organizationId, conversationId: row.id, taskId,
      createdAt: new Date(BASE + (minute + index) * 60_000) } })
  }
  return row.id
}

const walkCustomer = async (
  world: LinkedTicketsWorld, person: Person, team: 'a' | 'b', recordId = RECORD, provider = 'deepcrm', limit = 20,
) => {
  const services = await servicesFor(world, person, team)
  return walkGroup(world, person, team,
    { kind: 'crm_record', id: encodeCompositeEntityId('crm_record', [provider, 'person', recordId]) },
    'crm_record.tickets', [customerTicketsReader(world.prisma, services.actor)], limit)
}

/** The sales lifecycle keeps its own rows on a contact; they go before the organisation does. */
const teardown = async (world: LinkedTicketsWorld) => {
  await world.prisma.$executeRaw(Prisma.sql`DELETE FROM sales_relationships WHERE contact_id IN
    (SELECT id FROM comms_contacts WHERE organization_id = ${world.organizationId}::uuid)`)
  await teardownLinkedTicketsWorld(world)
}

const shape = (pages: WalkedPage[] | 'not_found') =>
  typeof pages === 'string' ? pages : pages.map((page) => [page.titles, page.more])

dbTest('conversations and tickets a reader cannot open change nothing: results, order, more and continuation', async () => {
  const world = await seedLinkedTicketsWorld()
  try {
    const { projects } = world
    const customer = await seedCustomer(world)
    const shared = await customer.a.endpoint('team')
    const own = await Promise.all([1, 2, 3].map((step) => createTicket(world, projects.launch, `Customer step ${step}`)))
    for (const [index, ticket] of own.entries()) {
      await conversation(world, customer.a, [shared.id], [ticket], 10 * (index + 1))
    }

    const people: Person[] = ['ada', 'pam']
    const read = async () => Promise.all(people.map(async (person) =>
      JSON.stringify([await walkCustomer(world, person, 'a', RECORD, 'deepcrm', 2), await walkCustomer(world, person, 'a')])))
    // The newest link wins even when another authorised report falls on the next page.
    const duplicate = await conversation(world, customer.a, [shared.id], [], 4)
    await world.prisma.commsConversationTicket.create({ data: {
      organizationId: world.organizationId, conversationId: duplicate, taskId: own[2]!,
      reportMessageId: randomUUID(), triggerId: randomUUID(), triage: 'pending', createdAt: new Date(BASE),
    } })
    const before = await read()

    // Twins, newer than every visible ticket and between them: a conversation in Pam's personal inbox, one that
    // also touches that inbox (every stream must be readable), a ticket in a project Ada cannot open, and
    // tickets in the sibling team's conversations of the same CRM record.
    const personal = await customer.a.endpoint('personal', 'pam')
    const guardedTicket = await createTicket(world, projects.guarded, 'Protected customer work')
    await conversation(world, customer.a, [personal.id], [await createTicket(world, projects.launch, 'Personal inbox work')], 15)
    await conversation(world, customer.a, [shared.id, personal.id],
      [await createTicket(world, projects.launch, 'Spans a private inbox')], 25)
    await conversation(world, customer.a, [shared.id], [guardedTicket, await createTicket(world, projects.guarded, 'Another')], 35)
    for (const minute of [45, 90, 91, 92]) {
      await conversation(world, customer.a, [await customer.a.endpoint('personal', 'pam').then((e) => e.id)],
        [await createTicket(world, projects.launch, `Newest hidden ${minute}`)], minute)
    }
    await conversation(world, customer.b, [(await customer.b.endpoint('team')).id],
      [await createTicket(world, projects.bravo, 'Team B customer work')], 50)
    assert.deepEqual(await read(), before, 'hidden twins change no field, order, "more" or continuation')

    const [ada, pam] = before.map((value) => JSON.parse(value) as [WalkedPage[], WalkedPage[]])
    assert.deepEqual(shape(ada?.[0]), [
      [['Customer step 3', 'Customer step 2'], true], [['Customer step 1'], false]])
    assert.deepEqual(shape(ada?.[1]), [[['Customer step 3', 'Customer step 2', 'Customer step 1'], false]])
    // The organisation owner opens every project of the team, so the Protected tickets are theirs to see
    // (but never the personal inbox's conversations, or the sibling team's).
    assert.deepEqual(shape(await walkCustomer(world, 'owen', 'a')), [[['Another', 'Protected customer work',
      'Customer step 3', 'Customer step 2', 'Customer step 1'], false]])
    // Pam is not a member of Launch: she may read the conversations, and no ticket.
    assert.deepEqual(shape(pam?.[1]), [[[], false]])
  } finally { await teardown(world) }
})

dbTest('the customer belongs to the selected team: sibling teams see nothing of each other, both ways', async () => {
  const world = await seedLinkedTicketsWorld()
  try {
    const { projects } = world
    const customer = await seedCustomer(world)
    const a = await createTicket(world, projects.launch, 'Team A customer work')
    const b = await createTicket(world, projects.bravo, 'Team B customer work')
    await conversation(world, customer.a, [(await customer.a.endpoint('team')).id], [a], 10)
    await conversation(world, customer.b, [(await customer.b.endpoint('team')).id], [b], 20)
    for (const person of ['ada', 'owen'] as const) {
      assert.deepEqual(shape(await walkCustomer(world, person, 'a')), [[['Team A customer work'], false]], person)
    }
    for (const person of ['dev', 'owen'] as const) {
      assert.deepEqual(shape(await walkCustomer(world, person, 'b')), [[['Team B customer work'], false]], person)
    }
    // A provider the team has no authority for, and a person outside the team, are the same refusal.
    assert.equal(await walkCustomer(world, 'ada', 'a', RECORD, 'hubspot'), 'not_found')
    assert.equal(await walkCustomer(world, 'dev', 'a'), 'not_found')
    // A record with no linked contact is a customer with no tickets, not a leak of which records exist.
    assert.deepEqual(shape(await walkCustomer(world, 'ada', 'a', randomUUID())), [[[], false]])
  } finally { await teardown(world) }
})
