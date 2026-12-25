import assert from 'node:assert/strict'
import test from 'node:test'
import { applyPackageDelta } from '@nessie/schemas'
import { linkedWireframe } from '../../packages/knowledge/test/linked-wireframe-fixture.mjs'
import { createFileSiteAgentCapabilities } from '../src/components/features/knowledge/file-site-agent'
import { createWireframeSiteAgentCapabilities } from '../src/components/features/knowledge/wireframe/wireframe-site-agent'

const fileFixture = (bytes = new TextEncoder().encode('Čau, original document')) => {
  const state = { version: 'version-one', canWrite: true, available: true, reads: 0, saved: [] as File[] }
  const definitions = createFileSiteAgentCapabilities({
    available: () => state.available, canWrite: () => state.canWrite, version: () => state.version,
    read: async () => { state.reads++; return { bytes, filename: 'Original.docx', mime: 'application/octet-stream' } },
    save: async (file, version) => {
      assert.equal(version, state.version)
      state.saved.push(file)
      state.version = 'version-two'
      return { id: state.version }
    },
  })
  const invoke = async (name: string, input: Record<string, unknown> = {}, signal = new AbortController().signal) =>
    await definitions.find(definition => definition.name === `document_file_${name}`)!
      .execute(input, { signal }) as Record<string, unknown>
  return { state, invoke, definitions }
}

test('file tools stage Unicode in contiguous byte chunks, then save the original file identity once', async () => {
  const fixture = fileFixture()
  assert.equal(JSON.stringify(fixture.definitions).includes('Original.docx'), false)
  const read = await fixture.invoke('read', { encoding: 'utf8' })
  assert.equal(read.data, 'Čau, original document')
  const first = new TextEncoder().encode('Dobrý ')
  const second = new TextEncoder().encode('den!')
  const base = { observation: read.observation, totalBytes: first.length + second.length, encoding: 'utf8' }
  const staged = await fixture.invoke('stage', { ...base, offset: 0, data: 'Dobrý ' })
  assert.equal(staged.persisted, false)
  assert.equal(fixture.state.saved.length, 0)
  assert.equal((await fixture.invoke('save', { observation: read.observation, upload: staged.upload })).reason,
    'file_upload_incomplete')
  const complete = await fixture.invoke('stage', { ...base, offset: staged.nextOffset, data: 'den!' })
  const saved = await fixture.invoke('save', { observation: read.observation, upload: complete.upload })
  assert.equal(saved.persisted, true)
  assert.equal(await fixture.state.saved[0]!.text(), 'Dobrý den!')
  assert.equal(fixture.state.saved[0]!.name, 'Original.docx')
  assert.equal((await fixture.invoke('save', { observation: read.observation, upload: complete.upload })).reason,
    'stale_document_observation')
})

test('binary source read and replacement preserve every byte without UTF-8 conversion', async () => {
  const original = Uint8Array.from([0, 255, 128, 80, 75, 3, 4])
  const fixture = fileFixture(original)
  const read = await fixture.invoke('read')
  assert.deepEqual(Buffer.from(read.data as string, 'base64'), Buffer.from(original))
  assert.equal((await fixture.invoke('read', { encoding: 'utf8' })).reason, 'document_source_not_utf8')
  const edited = Buffer.from([255, 0, 1, 2, 3])
  const staged = await fixture.invoke('stage', { observation: read.observation, offset: 0,
    totalBytes: edited.length, encoding: 'base64', data: edited.toString('base64') })
  await fixture.invoke('save', { observation: read.observation, upload: staged.upload })
  assert.deepEqual(Buffer.from(await fixture.state.saved[0]!.arrayBuffer()), edited)
})

test('text source chunks preserve a BOM and never split a Unicode surrogate pair', async () => {
  const original = '\uFEFF' + 'x'.repeat(3998) + '🌍 tail'
  const fixture = fileFixture(new TextEncoder().encode(original))
  const first = await fixture.invoke('read', { encoding: 'utf8' })
  assert.equal(first.nextOffset, 3999)
  const second = await fixture.invoke('read', { encoding: 'utf8', offset: first.nextOffset,
    observation: first.observation })
  assert.equal(String(first.data) + String(second.data), original)
  assert.equal((await fixture.invoke('stage', { observation: first.observation,
    offset: 0, totalBytes: 3, encoding: 'utf8', data: '\uD800' })).reason, 'invalid_file_text')
})

test('file transfer rejects incomplete, oversized, out-of-order, malformed and unobserved input before saving', async () => {
  const fixture = fileFixture()
  const read = await fixture.invoke('read')
  const base = { observation: read.observation, offset: 0, totalBytes: 3, encoding: 'base64', data: 'YWJj' }
  for (const [input, reason] of [
    [{ ...base, totalBytes: 10 * 1024 * 1024 + 1 }, 'invalid_arguments'],
    [{ ...base, data: 'invalid?!' }, 'invalid_file_base64'],
    [{ ...base, offset: 2 }, 'invalid_file_chunk'],
    [{ ...base, offset: 1, data: 'YQ==' }, 'file_chunk_out_of_order'],
    [{ ...base, observation: 'guessed' }, 'stale_document_observation'],
  ] as const) assert.equal((await fixture.invoke('stage', input)).reason, reason)
  assert.equal((await fixture.invoke('read', { offset: 2 })).reason, 'document_observation_required')
  assert.equal(fixture.state.saved.length, 0)
})

test('a changed version, permission loss, unmount and cancellation retire file writes', async () => {
  for (const change of ['version', 'permission', 'unmount', 'cancel']) {
    const fixture = fileFixture()
    const read = await fixture.invoke('read')
    const staged = await fixture.invoke('stage', { observation: read.observation,
      offset: 0, totalBytes: 1, encoding: 'utf8', data: 'x' })
    const controller = new AbortController()
    if (change === 'version') fixture.state.version = 'human-version'
    if (change === 'permission') fixture.state.canWrite = false
    if (change === 'unmount') fixture.state.available = false
    if (change === 'cancel') controller.abort()
    assert.equal((await fixture.invoke('save', { observation: read.observation, upload: staged.upload },
      controller.signal)).status, 'refused')
    assert.equal(fixture.state.saved.length, 0)
  }
})

test('wireframe tools read scoped source and apply exact atomic edits through the normal owner', async () => {
  const state = { available: true, canWrite: true, revision: 1, path: 'content/pages/home.yaml',
    document: linkedWireframe({ title: 'Site', home: 'Home', about: 'About', footer: 'Footer' }), writes: 0 }
  const definitions = createWireframeSiteAgentCapabilities({ available: () => state.available,
    canWrite: () => state.canWrite,
    read: () => ({ revision: state.revision, body: JSON.stringify(state.document), path: state.path }),
    edit: async delta => {
      state.document = applyPackageDelta(state.document, delta)
      state.writes++
      return { revision: ++state.revision }
    },
  })
  const invoke = async (name: string, input: Record<string, unknown> = {}) =>
    await definitions.find(definition => definition.name === `document_package_${name}`)!
      .execute(input, { signal: new AbortController().signal }) as Record<string, unknown>
  const inventory = await invoke('read')
  const path = (inventory.files as string[]).find(path => path.startsWith('content/pages/'))!
  const source = state.document.files[path]!
  const operation = { type: 'edit_file', path, find: source, replace: source.replace('Home', 'Bienvenue') }
  assert.equal((await invoke('edit', { observation: inventory.observation, operations: [operation] })).reason,
    'package_file_not_observed')
  const read = await invoke('read', { path, observation: inventory.observation })
  assert.equal((await invoke('edit', { observation: read.observation, operations: [operation] })).persisted, true)
  assert.equal(state.writes, 1)
  assert.equal((await invoke('edit', { observation: read.observation,
    operations: [{ type: 'set_mode', mode: 'line' }] })).reason, 'stale_document_observation')
  const current = await invoke('read')
  state.canWrite = false
  assert.equal((await invoke('edit', { observation: current.observation,
    operations: [{ type: 'set_mode', mode: 'line' }] })).reason, 'document_read_only')
  assert.equal(state.writes, 1)
})
