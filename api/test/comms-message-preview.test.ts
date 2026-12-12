import assert from 'node:assert/strict'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import { commsMessagePreview, loadCommsLatestMessages } from '../src/services/comms/message-preview.js'
import { createOverviewFixture } from './comms-overview-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

test('commsMessagePreview strips isolated styles, layout tables, and unclosed trailing tags from stored HTML emails', () => {
  const cssPadding = '.rule{color:#222;margin:0}'.repeat(150)
  const storedHtml = `<style type="text/x-nessie-email">body{font-family:sans-serif}${cssPadding}</style>`
    + '<table style="width:700px;border:0"><tbody><tr><td>Hi Clara, your IARC Live Rating Notice is ready.</td></tr></tbody></table>'
  const preview = commsMessagePreview(storedHtml)
  assert.equal(preview.includes('<style'), false)
  assert.equal(preview.includes('<table'), false)
  assert.equal(preview, 'Hi Clara, your IARC Live Rating Notice is ready.')

  const tableFirst = '<table style="width:700px;border:0;cellpadding:0"><tr><td>IARC Live Rating Notice: Fermentea</td></tr></table>'
  assert.equal(commsMessagePreview(tableFirst), 'IARC Live Rating Notice: Fermentea')
  assert.equal(commsMessagePreview('Update? Order <1234> looks good'), 'Update? Order <1234> looks good')
})

databaseTest('loadCommsLatestMessages skips large stored CSS blocks in SQL before previewing', async () => {
  const prisma = new PrismaClient()
  const fixture = await createOverviewFixture(prisma)
  try {
    const oversizedCss = '.brand-rule{padding:12px;color:#123456}'.repeat(120)
    const body = `<style type="text/x-nessie-email">${oversizedCss}</style>`
      + '<table style="width:700px;border:0"><tr><td>Visible summary after long CSS block</td></tr></table>'
    await prisma.commsMessage.create({
      data: {
        conversationId: fixture.ids.mineRecent,
        streamId: fixture.streamId,
        kind: 'inbound',
        body,
        occurredAt: new Date(Date.now() + 60_000),
      },
    })
    const latest = await loadCommsLatestMessages(prisma, [fixture.ids.mineRecent])
    const row = latest.get(fixture.ids.mineRecent)
    assert.ok(row)
    assert.equal(row.preview, 'Visible summary after long CSS block')
    assert.equal(row.preview.includes('x-nessie-email'), false)
  } finally {
    await fixture.cleanup()
    await prisma.$disconnect()
  }
})
