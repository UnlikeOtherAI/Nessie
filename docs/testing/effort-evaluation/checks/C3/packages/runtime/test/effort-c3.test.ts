import assert from 'node:assert/strict'
import test from 'node:test'
import { ToolCatalog, type CatalogOperation } from '../src/tool-catalog.js'

const operation = (name: string, description = `${name}.`, groupId = 'kelpie'): CatalogOperation => ({
  capabilityId: 'local-computers', capabilityLabel: 'Local computers', capabilityBrief: 'Approved programs.',
  groupId, summary: 'Browser operation.',
  descriptor: { toolName: name, description, inputSchema: { type: 'object', properties: {} } },
})
const search = (catalog: ToolCatalog, query: string, groupId = 'kelpie') => {
  const page = JSON.parse(catalog.execute({ action: 'search', groupId, query }).output)
  return { ...page, ids: page.operations.map((item: { id: string }) => item.id) as string[] }
}

test('an exact ID wins over longer names that contain it', () => {
  const catalog = new ToolCatalog([operation('open_tab_group'), operation('open_tab'), operation('kelpie_open_tab')])
  assert.deepEqual(search(catalog, 'open_tab').ids, ['open_tab'])
  assert.equal(search(catalog, 'open_tab').matchCount, 1)
})

test('segments match at the start, middle and end of a name and nowhere else', () => {
  const catalog = new ToolCatalog([operation('page_text_read'), operation('get_page_text_now'),
    operation('get_page_text'), operation('homepage_text'), operation('page_texture'), operation('page_get_text')])
  assert.deepEqual(search(catalog, 'page_text').ids.sort(), ['get_page_text', 'get_page_text_now', 'page_text_read'])
})

test('a literal mention ranks below a name match and a partial word is no mention', () => {
  const catalog = new ToolCatalog([operation('aa_helper', 'Call this after open_tab.'),
    operation('bb_helper', 'Call this after reopen_table.'), operation('zz_open_tab')])
  const ids = search(catalog, 'open_tab').ids
  assert.equal(ids[0], 'zz_open_tab')
  assert.equal(ids.includes('bb_helper'), false)
})

test('an ID from another group is reported unavailable in this one', () => {
  const catalog = new ToolCatalog([operation('kelpie_open_tab'), operation('mail_send', 'mail_send.', 'mail')])
  const page = search(catalog, 'mail_send')
  assert.deepEqual([page.ids, page.matchCount], [[], 0])
  assert.match(page.advice, /^No authorized operation in this scope has that ID/)
})

test('ordinary keywords still match terms', () => {
  const catalog = new ToolCatalog([operation('kelpie_open_tab'), operation('kelpie_close_tab')])
  assert.deepEqual(search(catalog, 'open').ids, ['kelpie_open_tab'])
  assert.equal(search(catalog, 'close_tab open_tab').ids.length, 2)
})
