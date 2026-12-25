import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { WIREFRAME_DESIGNER_SLUG } from '@nessie/team-admin'
import { openDesignTurn } from './design-turn.js'

const designer = { agent: { systemManaged: true, systemSlug: WIREFRAME_DESIGNER_SLUG } }
const prismaWith = (metadata: unknown) => ({ message: { findUnique: async () => ({ metadata }) } }) as never
const payload = { messageId: randomUUID() }

test('a turn from the studio reads its own document first, with the tool for that kind', async () => {
  const pageId = randomUUID()
  const html = await openDesignTurn(prismaWith({ wireframeContext: { pageId, kind: 'html', shareEdits: true } }), payload, designer)
  assert.equal(html?.read.call.toolName, 'html_file_read')
  assert.deepEqual(html?.read.call.arguments, { pageId })
  assert.ok(html?.toolIds.includes('html_file_edit'))
  const wireframe = await openDesignTurn(
    prismaWith({ wireframeContext: { pageId, shareEdits: true } }), payload, designer)
  assert.equal(wireframe?.read.call.toolName, 'wireframe_package_read')
  assert.ok(wireframe?.toolIds.includes('wireframe_package_edit'))
})

test('another agent, and a message that names no document, open no design turn', async () => {
  const context = { wireframeContext: { pageId: randomUUID(), shareEdits: true } }
  assert.equal(await openDesignTurn(prismaWith(context), payload,
    { agent: { systemManaged: false, systemSlug: WIREFRAME_DESIGNER_SLUG } }), null)
  assert.equal(await openDesignTurn(prismaWith(context), payload,
    { agent: { systemManaged: true, systemSlug: 'personal-assistant' } }), null)
  for (const metadata of [null, [], {}, { wireframeContext: { pageId: 'not-an-id', shareEdits: true } }]) {
    assert.equal(await openDesignTurn(prismaWith(metadata), payload, designer), null)
  }
})
