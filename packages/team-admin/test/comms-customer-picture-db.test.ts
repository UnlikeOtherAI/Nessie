import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { createFileService, getStorage } from '@nessie/runtime'

import {
  COMMS_CUSTOMER_PICTURE_REFRESH_MS,
  settleCommsCustomerPicture,
  type CommsCustomerPictureBytes,
  type CommsCustomerPictureClaim,
} from '../src/comms-customer-picture.js'
import { importCommsMetaEvents, type CommsMetaIntakeInput } from '../src/comms-meta-intake.js'
import { graphId, metaEvent, withMetaChannel, type MetaChannelFixture } from './comms-meta-support.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

// Two real 8×8 images, so the FileService strips and thumbnails them as it would a customer's photo.
const JPEG = Buffer.from('/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0o'
  + 'MCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAI'
  + 'AAgDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABQf/'
  + 'xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwC6AVSp/9k=', 'base64')
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEUlEQVQImWP43+OE'
  + 'FTEMLQkAN6tzQRS/2ugAAAAASUVORK5CYII=', 'base64')
const PICTURE_URL = 'https://scontent.xx.fbcdn.net/v/profile.jpg?oh=signed'

/** One live message from a customer, with a lookup that answers this profile. */
const deliver = (
  fixture: MetaChannelFixture,
  customerId: string,
  options: Pick<CommsMetaIntakeInput, 'lookupCustomer' | 'onCustomerPicture' | 'now'>,
) => importCommsMetaEvents(fixture.prisma, {
  endpointId: fixture.facebookEndpointId,
  events: [metaEvent(fixture, { customerId, text: 'Ahoj, máte to ještě skladem?' })],
  mode: 'live',
  ...options,
})

const streamOf = (fixture: MetaChannelFixture, customerId: string) =>
  fixture.prisma.commsStream.findUniqueOrThrow({
    where: { endpointId_externalStreamId: { endpointId: fixture.facebookEndpointId, externalStreamId: customerId } },
  })

databaseTest('the lookup claims the picture once, after the message is stored, and again a week later', async () => {
  await withMetaChannel(async (fixture) => {
    const customerId = graphId()
    const claims: CommsCustomerPictureClaim[] = []
    let lookups = 0
    let deliveries = 0
    const lookupCustomer = async () => {
      lookups += 1
      return { name: 'Jana Nováková', pictureUrl: PICTURE_URL }
    }
    const onCustomerPicture = async (claim: CommsCustomerPictureClaim) => {
      // The customer's message committed before anything is fetched.
      const stream = await fixture.prisma.commsStream.findUniqueOrThrow({ where: { id: claim.streamId } })
      assert.equal(await fixture.prisma.commsMessage.count({ where: { streamId: stream.id } }), deliveries)
      claims.push(claim)
      await fixture.prisma.commsStream.update({
        where: { id: claim.streamId }, data: { customerPictureCheckedAt: new Date(Date.now() + lookups * 1000) },
      })
    }
    const start = new Date()
    deliveries = 1
    await deliver(fixture, customerId, { lookupCustomer, onCustomerPicture, now: start })
    deliveries = 2
    await deliver(fixture, customerId, { lookupCustomer, onCustomerPicture, now: new Date(start.getTime() + 60_000) })
    assert.equal(lookups, 1, 'a known name and a fresh picture are not asked again')
    const weekLater = new Date(start.getTime() + COMMS_CUSTOMER_PICTURE_REFRESH_MS + 86_400_000)
    deliveries = 3
    await deliver(fixture, customerId, { lookupCustomer, onCustomerPicture, now: weekLater })
    assert.equal(lookups, 2)
    const stream = await streamOf(fixture, customerId)
    assert.deepEqual(claims, [
      { streamId: stream.id, pictureUrl: PICTURE_URL },
      { streamId: stream.id, pictureUrl: PICTURE_URL },
    ])
    assert.equal(stream.customerDisplayName, 'Jana Nováková')
  })
})

databaseTest('of two deliveries racing for one new customer, only the one that stored first checks the picture', async () => {
  await withMetaChannel(async (fixture) => {
    const customerId = graphId()
    const claims: CommsCustomerPictureClaim[] = []
    const onCustomerPicture = async (claim: CommsCustomerPictureClaim) => { claims.push(claim) }
    // The first delivery's lookup is still out when the second one stores the customer.
    await deliver(fixture, customerId, {
      onCustomerPicture,
      lookupCustomer: async () => {
        await deliver(fixture, customerId, {
          onCustomerPicture,
          lookupCustomer: async () => ({ name: 'Second', pictureUrl: `${PICTURE_URL}&second` }),
        })
        return { name: 'First', pictureUrl: `${PICTURE_URL}&first` }
      },
    })
    assert.deepEqual(claims.map((claim) => claim.pictureUrl), [`${PICTURE_URL}&second`])
    assert.equal(await fixture.prisma.commsMessage.count({
      where: { streamId: (await streamOf(fixture, customerId)).id },
    }), 2)
  })
})

databaseTest('a failed lookup or a history name claims nothing', async () => {
  await withMetaChannel(async (fixture) => {
    const claims: CommsCustomerPictureClaim[] = []
    const onCustomerPicture = async (claim: CommsCustomerPictureClaim) => { claims.push(claim) }
    await deliver(fixture, graphId(), {
      onCustomerPicture, lookupCustomer: async () => { throw new Error('Graph unavailable') },
    })
    await importCommsMetaEvents(fixture.prisma, {
      endpointId: fixture.facebookEndpointId,
      events: [metaEvent(fixture, { customerId: graphId(), text: 'staré', occurredAt: '2026-01-02T10:00:00.000Z' })],
      mode: 'history',
      onCustomerPicture,
      lookupCustomer: async () => ({ name: 'From the conversation list' }),
    })
    assert.deepEqual(claims, [])
  })
})

databaseTest('a stored picture replaces the last one, a missing one clears it, and the team’s storage nets out', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'comms-picture-'))
  try {
    await withMetaChannel(async (fixture) => {
      const files = createFileService({
        prisma: fixture.prisma,
        storage: getStorage({ provider: 'filesystem', localPath: dir }),
        maxUploadBytes: 4 * 1024 * 1024,
      })
      const customerId = graphId()
      await deliver(fixture, customerId, {})
      const { id: streamId } = await streamOf(fixture, customerId)
      const served: Array<CommsCustomerPictureBytes | null> = [
        { bytes: JPEG, mime: 'image/jpeg' }, { bytes: PNG, mime: 'image/png' }, null,
      ]
      const settle = (pictureUrl: string | null) => settleCommsCustomerPicture(fixture.prisma, {
        files, download: async () => served.shift() ?? null,
      }, { streamId, pictureUrl })

      assert.equal(await settle(PICTURE_URL), 'stored')
      const first = await streamOf(fixture, customerId)
      assert.ok(first.customerPictureAttachmentId)
      assert.ok(first.customerPictureCheckedAt)
      const firstFile = await fixture.prisma.attachment.findUniqueOrThrow({
        where: { id: first.customerPictureAttachmentId },
      })
      assert.equal(firstFile.mime, 'image/jpeg')
      assert.equal(firstFile.uploaderId, null)
      assert.ok(firstFile.thumbnailKey, 'the Inbox draws the thumbnail')

      assert.equal(await settle(PICTURE_URL), 'stored')
      const second = await streamOf(fixture, customerId)
      assert.notEqual(second.customerPictureAttachmentId, first.customerPictureAttachmentId)
      assert.equal(await fixture.prisma.attachment.count({ where: { id: firstFile.id } }), 0, 'the old file is deleted')

      assert.equal(await settle(PICTURE_URL), 'failed', 'bytes that are not a picture leave the last one')
      const kept = await streamOf(fixture, customerId)
      assert.equal(kept.customerPictureAttachmentId, second.customerPictureAttachmentId)

      assert.equal(await settle(null), 'cleared')
      const cleared = await streamOf(fixture, customerId)
      assert.equal(cleared.customerPictureAttachmentId, null)
      assert.equal(await fixture.prisma.attachment.count({
        where: { organizationId: fixture.organizationId },
      }), 0)
      assert.equal(await files.usageForScope({ organizationId: fixture.organizationId, teamId: fixture.teamId }), 0n)

      assert.equal(await settleCommsCustomerPicture(fixture.prisma, {
        files, download: async () => ({ bytes: JPEG, mime: 'image/jpeg' }),
      }, { streamId: '00000000-0000-4000-8000-000000000000', pictureUrl: PICTURE_URL }), 'gone')
    })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
