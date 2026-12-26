import assert from 'node:assert/strict'
import test from 'node:test'
import { ToolCatalog, type CatalogGuide, type CatalogOperation,
  type CatalogSelectionError } from '../src/tool-catalog.js'

const operation = (id: string, capabilityId = 'mail', groupId?: string): CatalogOperation => ({
  capabilityId, capabilityLabel: capabilityId, capabilityBrief: `Use ${capabilityId}.`,
  descriptor: { toolName: id, description: `Use ${id}.`, inputSchema: { type: 'object' } },
  summary: id, ...(groupId ? { groupId, groupLabel: groupId } : {}),
})
const guide: CatalogGuide = { capabilityId: 'mail', capabilityLabel: 'Mail', capabilityBrief: 'Use mail.',
  entries: [{ id: 'guide:mail', summary: 'Mail guide', guide: 'Read the authorized mailbox.' },
    { id: 'reference:policy', summary: 'Policy guide', guide: 'Read only the selected team.', groupId: 'policy' }] }
const refusal = (catalog: ToolCatalog, args: Record<string, unknown>): CatalogSelectionError => {
  const before = catalog.snapshot()
  const result = catalog.execute(args)
  assert.equal(result.success, false)
  assert.equal(result.correctable, true)
  assert.ok(result.selectionError)
  assert.equal(result.loaded, undefined)
  assert.deepEqual(JSON.parse(result.output), result.selectionError)
  assert.ok(Buffer.byteLength(result.output) <= 8_000)
  assert.deepEqual(catalog.snapshot(), before, 'diagnostics must not alter the offered schemas')
  return result.selectionError
}

test('an exact operation in groupId recovers through an explicit later load', () => {
  const catalog = new ToolCatalog([operation('email_read')])
  for (const action of ['open', 'search', 'load']) {
    const error = refusal(catalog, { action, capabilityId: 'mail', groupId: 'email_read' })
    assert.equal(error.reason, 'wrong_namespace')
    assert.equal(error.field, 'groupId')
    assert.equal(error.expectedKind, 'group')
    assert.deepEqual(error.matches.map((entry) => [entry.kind, entry.id]), [['operation', 'email_read']])
    assert.deepEqual(error.recovery, [{ action: 'load', operationIds: ['email_read'] }])
  }
  assert.deepEqual(catalog.snapshot().activeIds, [])
  assert.equal(catalog.execute({ action: 'load', operationIds: ['email_read'] }).success, true)
  assert.deepEqual(catalog.snapshot().activeIds, ['email_read'])
})

test('an operation supplied as a capability retains its exact namespace and supported call', () => {
  const catalog = new ToolCatalog([operation('email_read')])
  const error = refusal(catalog, { action: 'open', capabilityId: 'email_read' })
  assert.equal(error.reason, 'wrong_namespace')
  assert.equal(error.matches[0]?.capabilityId, 'mail')
  assert.deepEqual(error.recovery, [{ action: 'load', operationIds: ['email_read'] }])
})

test('reference IDs are opened as guidance and cannot load or release an operation', () => {
  const catalog = new ToolCatalog([operation('email_read')], undefined, [guide])
  for (const args of [
    { action: 'load', operationIds: ['reference:policy'] },
    { action: 'release', operationIds: ['email_read', 'reference:policy'] },
  ]) {
    const error = refusal(catalog, args)
    assert.equal(error.reason, 'wrong_namespace')
    assert.deepEqual(error.matches.map((entry) => entry.kind), ['reference'])
    assert.deepEqual(error.recovery, [{ action: 'open', capabilityId: 'mail', groupId: 'policy' }])
    assert.deepEqual(error.unknown, ['reference:policy'])
  }
  const error = refusal(catalog, { action: 'load', operationIds: ['guide:mail'] })
  const opened = catalog.execute(error.recovery[0]!)
  assert.equal(opened.success, true)
  assert.match(opened.output, /Read the authorized mailbox/)
  assert.deepEqual(catalog.snapshot().activeIds, [])
})

test('group entry IDs point to their structural groupId without stripping arbitrary prefixes', () => {
  const catalog = new ToolCatalog([operation('email_read', 'mail', 'inbox')])
  for (const args of [
    { action: 'load', operationIds: ['group:inbox'] },
    { action: 'open', capabilityId: 'mail', groupId: 'group:inbox' },
  ]) {
    const error = refusal(catalog, args)
    assert.deepEqual(error.matches.map((entry) => [entry.kind, entry.groupId]), [['group', 'inbox']])
    assert.deepEqual(error.recovery, [{ action: 'open', capabilityId: 'mail', groupId: 'inbox' }])
  }
  assert.equal(refusal(catalog, { action: 'load', operationIds: ['other:inbox'] }).reason, 'unknown_id')
})

test('reference-only group load points to its readable guide with no callable selection', () => {
  const catalog = new ToolCatalog([], undefined, [guide])
  const error = refusal(catalog, { action: 'load', capabilityId: 'mail', groupId: 'policy' })
  assert.equal(error.reason, 'reference_only')
  assert.deepEqual(error.recovery, [{ action: 'open', capabilityId: 'mail', groupId: 'policy' }])
  assert.equal(catalog.execute(error.recovery[0]!).success, true)
  assert.equal(catalog.hasOperation('reference:policy'), false)
})

test('unknown structural filters are failures distinct from valid searches with no matches', () => {
  const catalog = new ToolCatalog([operation('email_read', 'mail', 'inbox')])
  const capability = refusal(catalog, { action: 'search', capabilityId: 'unavailable', query: 'email' })
  assert.equal(capability.reason, 'unknown_id')
  assert.deepEqual(capability.availableChildren.map((entry) => entry.id), ['mail'])
  const group = refusal(catalog, { action: 'search', capabilityId: 'mail', groupId: 'unavailable' })
  assert.equal(group.field, 'groupId')
  assert.ok(group.availableChildren.some((entry) => entry.kind === 'group' && entry.groupId === 'inbox'))
  const empty = catalog.execute({ action: 'search', capabilityId: 'mail', groupId: 'inbox', query: 'missing' })
  assert.equal(empty.success, true)
  assert.equal(JSON.parse(empty.output).matchCount, 0)
})

test('diagnostics contain only admitted namespace metadata and respect an explicit capability filter', () => {
  const catalog = new ToolCatalog([operation('email_read'), operation('file_read', 'files')])
  const otherScope = refusal(catalog, { action: 'open', capabilityId: 'mail', groupId: 'file_read' })
  assert.equal(otherScope.reason, 'unknown_id')
  assert.deepEqual(otherScope.matches, [])
  assert.ok(otherScope.availableChildren.every((entry) => entry.capabilityId === 'mail'))
  const unavailable = refusal(catalog, { action: 'load', operationIds: ['denied_read'] })
  assert.equal(unavailable.matchCount, 0)
  assert.ok(unavailable.availableChildren.every((entry) => entry.kind === 'capability'))
  for (const id of ['EMAIL_READ', 'email_reed', 'čti_poštů']) {
    assert.equal(refusal(catalog, { action: 'load', operationIds: [id] }).reason, 'unknown_id')
  }
})

test('unknown group children page completely with stable exact IDs and a bounded result', () => {
  const operations = Array.from({ length: 83 }, (_, index) => operation(`read_${String(index).padStart(3, '0')}`))
  const catalog = new ToolCatalog(operations)
  let cursor: number | null = 0
  const ids: string[] = []
  while (cursor !== null) {
    const error = refusal(catalog, { action: 'open', capabilityId: 'mail', groupId: 'missing', cursor })
    ids.push(...error.availableChildren.map((entry) => entry.id))
    assert.equal(error.availableCount, operations.length)
    assert.ok(error.nextCursor === null || error.nextCursor > cursor)
    cursor = error.nextCursor
  }
  assert.deepEqual(ids, operations.map((entry) => entry.descriptor.toolName))
})

test('dynamic discovery adds and withdraws recovery metadata with the current catalogue revision', () => {
  const catalog = new ToolCatalog([operation('email_read')])
  assert.equal(refusal(catalog, { action: 'load', groupId: 'program_read' }).reason, 'unknown_id')
  catalog.addOperations([operation('program_read', 'local-computers', 'program')])
  const discovered = catalog.snapshot()
  const error = refusal(catalog, { action: 'load', groupId: 'program_read' })
  assert.equal(error.reason, 'wrong_namespace')
  assert.deepEqual(error.recovery, [{ action: 'load', operationIds: ['program_read'] }])
  catalog.dropOperations(['program_read'])
  assert.notEqual(catalog.snapshot().revision, discovered.revision)
  const withdrawn = refusal(catalog, { action: 'load', groupId: 'program_read' })
  assert.equal(withdrawn.reason, 'unknown_id')
  assert.deepEqual(withdrawn.availableChildren.map((entry) => entry.id), ['mail'])
})

test('one wrong name in a load does not cost the operations that were named right', () => {
  const catalog = new ToolCatalog([operation('email_read'), operation('email_send')], undefined, [guide])
  const result = catalog.execute({ action: 'load',
    operationIds: ['email_read', 'emails_list', 'reference:policy', 'emails_list', 'email_send'] })
  assert.equal(result.success, true)
  assert.deepEqual(result.loaded, ['email_read', 'email_send'], 'only real operations enter the disclosure receipt')
  assert.deepEqual(catalog.snapshot().activeIds, ['email_read', 'email_send'])
  const receipt = JSON.parse(result.output) as Record<string, unknown>
  assert.deepEqual([receipt.unknown, receipt.unknownCount, receipt.omittedCount],
    [['emails_list', 'reference:policy'], 2, 0])
  assert.match(String(receipt.unknownAdvice), /search/)
  const clean = JSON.parse(catalog.execute({ action: 'load', operationIds: ['email_read'] }).output) as object
  assert.ok(!('unknown' in clean) && !('unknownAdvice' in clean))
  const long = catalog.execute({ action: 'load', operationIds: ['email_read',
    ...Array.from({ length: 20 }, (_, index) => `${'\u0000'.repeat(9_000)}${index}`)] })
  assert.equal(long.success, true)
  assert.ok(new TextEncoder().encode(long.output).length <= 8_000)
})

test('long and escaped unknown IDs remain bounded without producing repaired IDs', () => {
  const catalog = new ToolCatalog([operation('email_read')])
  const error = refusal(catalog, { action: 'load', operationIds: Array.from({ length: 20 },
    (_, index) => `${'\u0000'.repeat(9_000)}${index}`) })
  assert.equal(error.unknownCount, 20)
  assert.ok(error.omittedCount! > 0)
  assert.equal(error.requestedIdTruncated, true)
  assert.deepEqual(error.recovery, [{ action: 'list' }])
})

test('an empty capabilityId is ignored on search while still refused on open', () => {
  const catalog = new ToolCatalog([operation('email_read')])
  const search = catalog.execute({ action: 'search', capabilityId: '', query: 'email' })
  assert.equal(search.success, true)
  assert.equal(refusal(catalog, { action: 'open', capabilityId: '' }).reason, 'unknown_id')
})

test('an oversized metadata ID cannot leave recovery pagination on a nonadvancing cursor', () => {
  const catalog = new ToolCatalog([operation('a'.repeat(9_000)), operation('email_read')])
  const error = refusal(catalog, { action: 'open', capabilityId: 'mail', groupId: 'missing' })
  assert.equal(error.oversizedChildCount, 1)
  assert.deepEqual(error.availableChildren.map((entry) => entry.id), ['email_read'])
  assert.equal(error.nextCursor, null)
})
