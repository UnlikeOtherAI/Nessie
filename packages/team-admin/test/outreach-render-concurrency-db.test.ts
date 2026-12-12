import assert from 'node:assert/strict'
import test from 'node:test'

import { prepareOutreachRenderings } from '../src/outreach/render.js'
import { outreachFixture } from './outreach-fixture.js'

test('overlapping reviews keep one frozen rendering per language and both return it', async (t) => {
  const f = await outreachFixture(t)
  const batch = await f.readyBatch({ sourceLanguage: 'en', translate: true,
    audience: { kind: 'addresses', items: [{ name: 'Jana', to: '+420601900001' }] } })
  await f.prisma.outreachRecipient.updateMany({ where: { batchId: batch.id }, data: { language: 'de' } })
  let arrived = 0
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  const translate = async () => {
    arrived += 1
    if (arrived === 2) release()
    await gate
    return { translatedText: 'Hallo {{first_name}}, der Raum ist geschlossen.' }
  }
  const prepared = await Promise.all([1, 2].map(() =>
    prepareOutreachRenderings(f.prisma, f.scope, batch.id, { translate })))
  assert.equal(arrived, 2, 'both reviews prepared outside the write lock')
  const renderings = (await f.prisma.outreachBatch.findUniqueOrThrow({ where: { id: batch.id }, select: { renderings: true } })).renderings as Array<{ language: string; body: string; translatedFromRevision: number }>
  assert.equal(renderings.length, 1)
  assert.equal(renderings[0]!.translatedFromRevision, batch.revision)
  const frozen = ['de', 'Hallo {{first_name}}, der Raum ist geschlossen.', batch.revision]
  assert.deepEqual(prepared.map((row) => row.renderings.map((rendering) =>
    [rendering.language, rendering.body, rendering.translatedFromRevision])), [[frozen], [frozen]])
  const retried = await prepareOutreachRenderings(f.prisma, f.scope, batch.id, {
    translate: async () => { throw new Error('A retry must reuse the reviewed rendering') },
  })
  assert.equal(retried.renderings[0]!.body, renderings[0]!.body)
})
