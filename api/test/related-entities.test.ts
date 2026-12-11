import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { projectCreatedMessageTicketLinks } from '@nessie/db'
import { EntityRelatedResponseSchema } from '@nessie/schemas'

import { ticketPresentedInReader } from '../src/services/entity-related-readers.js'
import { actorOf, servicesFor, walkGroup, type WalkedPage } from './related-entities-support.js'
import {
  createTicket, seedLinkedTicketsWorld, teardownLinkedTicketsWorld, type LinkedTicketsWorld, type Person,
} from './task-document-links-tickets-support.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

/**
 * "Presented in": the messages that present a ticket
 * (docs/plans/2026-12-09-nessie-ontology/step3-related-sweep.md).
 * Every check runs the real service with the route's own seed and reader
 * against a real database, for people read as they are in the app.
 */

const BASE = Date.UTC(2026, 11, 1, 9)
const at = (minute: number) => new Date(BASE + minute * 60_000)

type Room = { channelId: string; threadId: string }

const makeRoom = async (
  world: LinkedTicketsWorld, project: string, team: string, label: string,
  access: { visibility: 'public' | 'private'; members?: Person[] },
): Promise<Room> => {
  const channel = await world.prisma.channel.create({ data: {
    label: `${label}-${randomUUID().slice(0, 6)}`, slug: `${label}-${randomUUID().slice(0, 8)}`,
    organizationId: world.organizationId, projectId: project, teamId: team, type: 'standard',
    visibility: access.visibility,
    ...(access.members
      ? { members: { create: access.members.map((person) => ({ userId: world.users[person] })) } } : {}),
  } })
  const thread = await world.prisma.thread.create({ data: { channelId: channel.id, title: 'General' } })
  return { channelId: channel.id, threadId: thread.id }
}

/** A message that presents tickets, projected in the same transaction as the write, as the writers do. */
const present = async (
  world: LinkedTicketsWorld, room: Room, content: string, tickets: string[], minute: number,
  extra: { role?: 'assistant' | 'system'; deletedAt?: Date; basis?: boolean } = {},
) => {
  const metadata = { taskListPresentation: { schemaVersion: 1, taskIds: tickets } }
  return world.prisma.$transaction(async (tx) => {
    const message = await tx.message.create({ data: {
      content, role: extra.role ?? 'assistant', threadId: room.threadId, metadata, createdAt: at(minute),
      ...(extra.deletedAt ? { deletedAt: extra.deletedAt } : {}),
    } })
    if (extra.basis) {
      await tx.messageBasisScope.create({ data: { messageId: message.id, organizationId: world.organizationId,
        scopeType: 'channel', scopeId: room.channelId } })
    }
    await projectCreatedMessageTicketLinks(tx, { id: message.id, metadata })
    return message.id
  })
}

const readersFor = async (world: LinkedTicketsWorld, person: Person, team: 'a' | 'b') => {
  const services = await servicesFor(world, person, team)
  return [ticketPresentedInReader(world.prisma, services.actor, services.personDisplays)]
}

const walkPresented = async (
  world: LinkedTicketsWorld, person: Person, team: 'a' | 'b', ticketId: string, limit = 20,
) => walkGroup(world, person, team, { kind: 'ticket', id: ticketId }, 'ticket.presented_in',
  await readersFor(world, person, team), limit)

const shape = (pages: WalkedPage[] | 'not_found') =>
  typeof pages === 'string' ? pages : pages.map((page) => [page.titles, page.more])

dbTest('messages a reader cannot open change nothing: results, order, more and continuation', async () => {
  const world = await seedLinkedTicketsWorld()
  try {
    const { projects, teams } = world
    const ticket = await createTicket(world, projects.launch, 'Ship the plan')
    const general = await makeRoom(world, projects.launch, teams.a, 'general', { visibility: 'public' })
    for (let step = 1; step <= 5; step += 1) await present(world, general, `Readable ${step}`, [ticket], step * 10)

    const people: [Person, 'a'][] = [['ada', 'a'], ['owen', 'a'], ['pia', 'a'], ['sam', 'a']]
    const read = async () => Promise.all(people.map(async ([person, team]) =>
      JSON.stringify([await walkPresented(world, person, team, ticket, 2),
        await walkPresented(world, person, team, ticket, 5)])))
    const before = await read()

    // Twins that must change nothing: newer than every readable one and between them. A private room Ada is
    // not in; a message carrying a disclosure basis; a deleted one; a system one; and rows in a sibling team's room.
    const secret = await makeRoom(world, projects.launch, teams.a, 'secret', { visibility: 'private', members: ['pam'] })
    const bravo = await makeRoom(world, projects.bravo, teams.b, 'bravo', { visibility: 'public' })
    for (const minute of [5, 25, 55, 100, 101, 102, 103, 104]) await present(world, secret, `Secret ${minute}`, [ticket], minute)
    await present(world, general, 'With basis', [ticket], 35, { basis: true })
    await present(world, general, 'Removed', [ticket], 45, { deletedAt: new Date() })
    await present(world, general, 'System notice', [ticket], 70, { role: 'system' })
    for (const minute of [12, 99]) await present(world, bravo, `Bravo ${minute}`, [ticket], minute)
    assert.deepEqual(await read(), before, 'hidden twins change no field, order, "more" or continuation')

    const [ada, , , sam] = before.map((value) => JSON.parse(value) as [WalkedPage[] | 'not_found', WalkedPage[] | 'not_found'])
    assert.deepEqual(shape(ada?.[0]), [
      [['Readable 5', 'Readable 4'], true], [['Readable 3', 'Readable 2'], true], [['Readable 1'], false]])
    // Exactly one page of readable rows says nothing more, though newer hidden twins exist.
    assert.deepEqual(shape(ada?.[1]), [[['Readable 5', 'Readable 4', 'Readable 3', 'Readable 2', 'Readable 1'], false]])
    assert.deepEqual(before[1], before[0], 'an organisation owner reads through the same rooms')
    assert.equal(sam?.[0], 'not_found', 'a member outside the project cannot open the ticket')
    assert.equal(JSON.parse(before[2] as string)[0], 'not_found')
  } finally { await teardownLinkedTicketsWorld(world) }
})

dbTest('sibling teams see nothing of each other, both ways, and missing, hidden and sibling ids answer alike', async () => {
  const world = await seedLinkedTicketsWorld()
  try {
    const { projects, teams } = world
    const aTicket = await createTicket(world, projects.launch, 'Team A work')
    const bTicket = await createTicket(world, projects.bravo, 'Team B work')
    const aRoom = await makeRoom(world, projects.launch, teams.a, 'a-room', { visibility: 'public' })
    const bRoom = await makeRoom(world, projects.bravo, teams.b, 'b-room', { visibility: 'public' })
    await present(world, aRoom, 'A presents A', [aTicket], 1)
    await present(world, bRoom, 'B presents B', [bTicket], 2)
    // Rows across the boundary, which no write path makes, still show nothing on either side.
    await present(world, bRoom, 'B presents A', [aTicket], 3)
    await present(world, aRoom, 'A presents B', [bTicket], 4)

    for (const person of ['ada', 'owen'] as const) {
      assert.deepEqual(shape(await walkPresented(world, person, 'a', aTicket)), [[['A presents A'], false]], person)
      assert.equal(await walkPresented(world, person, 'a', bTicket), 'not_found', person)
    }
    for (const person of ['dev', 'owen'] as const) {
      assert.deepEqual(shape(await walkPresented(world, person, 'b', bTicket)), [[['B presents B'], false]], person)
      assert.equal(await walkPresented(world, person, 'b', aTicket), 'not_found', person)
    }
    // Missing, hidden (another project's) and sibling-team tickets are the same answer.
    const hidden = await createTicket(world, projects.guarded, 'Protected work')
    for (const id of [randomUUID(), hidden, bTicket, 'not-a-ticket']) {
      assert.equal(await walkPresented(world, 'ada', 'a', id), 'not_found', id)
    }
  } finally { await teardownLinkedTicketsWorld(world) }
})

dbTest('the stored edge is an index: a message whose live metadata dropped the ticket is gone', async () => {
  const world = await seedLinkedTicketsWorld()
  try {
    const { projects, teams } = world
    const ticket = await createTicket(world, projects.launch, 'Ship the plan')
    const room = await makeRoom(world, projects.launch, teams.a, 'general', { visibility: 'public' })
    const kept = await present(world, room, 'Kept', [ticket], 1)
    const edited = await present(world, room, 'Edited away', [ticket], 2)
    // The row is still there; the message no longer names the ticket.
    await world.prisma.message.update({ where: { id: edited }, data: { metadata: { other: true } } })
    assert.equal(await world.prisma.entityLink.count({ where: { sourceId: edited } }), 1)
    assert.deepEqual(shape(await walkPresented(world, 'ada', 'a', ticket)), [[['Kept'], false]])
    // A message that presents two tickets is found from each.
    const other = await createTicket(world, projects.launch, 'Second')
    await present(world, room, 'Both', [ticket, other], 3)
    assert.deepEqual(shape(await walkPresented(world, 'ada', 'a', other)), [[['Both'], false]])
    assert.equal(kept.length > 0, true)
  } finally { await teardownLinkedTicketsWorld(world) }
})

dbTest('a continuation is bound to the person it was issued to', async () => {
  const world = await seedLinkedTicketsWorld()
  try {
    const { projects, teams } = world
    const ticket = await createTicket(world, projects.launch, 'Ship the plan')
    const room = await makeRoom(world, projects.launch, teams.a, 'general', { visibility: 'public' })
    for (let step = 1; step <= 4; step += 1) await present(world, room, `Readable ${step}`, [ticket], step)
    const { relatedEntities, RelatedEntityCursorError } = await import('@nessie/retrieval')
    const { memoryCodec } = await import('./related-entities-support.js')
    const { personRelatedSeeds, relatedViewer } = await import('../src/services/entity-related-readers.js')
    const codec = memoryCodec()
    const asAda = await servicesFor(world, 'ada', 'a')
    const readers = await readersFor(world, 'ada', 'a')
    const first = await relatedEntities({ viewer: relatedViewer(asAda.actor), seed: { kind: 'ticket', id: ticket },
      links: ['ticket.presented_in'], limit: 2, seeds: personRelatedSeeds(asAda), readers, continuation: codec })
    const group = EntityRelatedResponseSchema.parse(first).groups[0]
    assert.ok(group?.state === 'found' && group.next)
    // Owen reads the same ticket, and cannot continue Ada's page.
    const asOwen = await servicesFor(world, 'owen', 'a')
    await assert.rejects(relatedEntities({ viewer: relatedViewer(asOwen.actor), seed: { kind: 'ticket', id: ticket },
      links: ['ticket.presented_in'], limit: 2, cursor: group.next, seeds: personRelatedSeeds(asOwen), readers, continuation: codec }),
    RelatedEntityCursorError)
    assert.equal(actorOf(world, 'ada', 'a').actor.actorId, world.users.ada)
  } finally { await teardownLinkedTicketsWorld(world) }
})
