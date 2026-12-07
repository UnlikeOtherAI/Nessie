import assert from 'node:assert/strict'
import test from 'node:test'
import { parseDocumentPackage, starterWireframe } from '@nessie/schemas'
import type { KnowledgePageRecord } from '@nessie/knowledge'
import { exportDocumentPackage, importDocumentPackage } from '../src/services/document-package-archive.js'
import { dbAvailable, seedSpreadsheetRoutes } from './spreadsheet-route-fixture.js'

const dbTest = dbAvailable ? test : test.skip

dbTest('package routes preserve read/write access, private conversations and portable ZIP content', async () => {
  const fixture = await seedSpreadsheetRoutes('wireframe-routes')
  try {
    const content = starterWireframe({ title: 'Website', home: 'Home', about: 'About', footer: 'Shared footer' })
    const created = await fixture.request('owner', { method: 'POST',
      url: `/api/knowledge-base/spaces/${fixture.readOnlySpaceId}/pages`,
      payload: { kind: 'package', title: 'Website', body: JSON.stringify(content) },
    })
    assert.equal(created.statusCode, 201, created.body)
    const page = (created.json() as { data: KnowledgePageRecord }).data
    const base = `/api/knowledge-base/pages/${page.id}/package`
    const delta = { revision: page.revision, operations: [{ type: 'set_mode', mode: 'line' }] }
    assert.equal((await fixture.request('reader', {
      method: 'PATCH', url: base, payload: delta,
    })).statusCode, 403)
    assert.equal((await fixture.request('reader', {
      method: 'POST', url: `${base}/conversation`, payload: {},
    })).statusCode, 403)
    assert.equal((await fixture.request('outsider', {
      method: 'GET', url: `${base}/download`,
    })).statusCode, 403)

    const conversations: string[] = []
    for (const actor of ['owner', 'owner', 'member'] as const) {
      const response = await fixture.request(actor, { method: 'POST', url: `${base}/conversation`, payload: {} })
      assert.equal(response.statusCode, 200, response.body)
      conversations.push((response.json() as { data: { threadId: string } }).data.threadId)
    }
    assert.equal(conversations[0], conversations[1])
    assert.notEqual(conversations[0], conversations[2])

    const edited = await fixture.request('member', { method: 'PATCH', url: base, payload: delta })
    assert.equal(edited.statusCode, 200, edited.body)
    const saved = (edited.json() as { data: KnowledgePageRecord }).data
    assert.equal(saved.revision, page.revision + 1)
    assert.ok(fixture.published.some(entry => entry.pageId === page.id && entry.event === 'package.changed'))
    assert.equal((await fixture.request('owner', {
      method: 'PATCH', url: base, payload: delta,
    })).statusCode, 409)
    const downloaded = await fixture.request('reader', { method: 'GET', url: `${base}/download` })
    assert.equal(downloaded.statusCode, 200, downloaded.body)
    assert.match(String(downloaded.headers['content-disposition']), /Website\.wf\.zip/)
    const exported = importDocumentPackage(downloaded.rawPayload)
    assert.equal(exported.settings.mode, 'line')
    assert.deepEqual(exported.files, content.files)

    const boundary = 'wireframe-package-test-boundary'
    const multipartZip = (archive: Buffer) => Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="Website.wf.zip"\r\n`
        + 'Content-Type: application/zip\r\n\r\n'), archive, Buffer.from(`\r\n--${boundary}--\r\n`),
    ])
    const payload = multipartZip(downloaded.rawPayload)
    const imported = await fixture.request('owner', { method: 'POST',
      url: `/api/knowledge-base/spaces/${fixture.spaceId}/packages/import`,
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` }, payload,
    })
    assert.equal(imported.statusCode, 201, imported.body)
    const copy = (imported.json() as { data: KnowledgePageRecord }).data
    assert.equal(copy.kind, 'package')
    assert.equal(copy.title, 'Website')
    assert.notEqual(copy.id, page.id)
    assert.deepEqual(parseDocumentPackage(copy.latestVersion!.body!), exported)
    const replacementUrl = `${base}?revision=${saved.revision}`
    const replacement = starterWireframe({ title: 'New site', home: 'Orders', about: 'Order detail', footer: 'Updated' })
    const upload = { method: 'PUT' as const, url: replacementUrl,
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: multipartZip(exportDocumentPackage(replacement)) }
    assert.equal((await fixture.request('reader', upload)).statusCode, 403)
    assert.equal((await fixture.request('outsider', upload)).statusCode, 403)
    assert.equal((await fixture.request('member', { ...upload, url: base })).statusCode, 400)
    const rejected = await fixture.request('member', { ...upload,
      payload: multipartZip(Buffer.from('invalid zip')) })
    assert.equal(rejected.statusCode, 400, rejected.body)
    const replaced = await fixture.request('member', upload)
    assert.equal(replaced.statusCode, 200, replaced.body)
    const receipt = replaced.json().data as { pageId: string; versionId: string; revision: number }
    assert.equal(receipt.pageId, page.id)
    assert.equal(receipt.revision, saved.revision + 1)
    assert.notEqual(receipt.versionId, saved.latestVersion?.id)
    assert.equal((await fixture.request('member', upload)).statusCode, 409)
    const latest = await fixture.request('reader', { method: 'GET', url: `${base}/download` })
    assert.deepEqual(importDocumentPackage(latest.rawPayload), replacement)
    assert.equal(await fixture.prisma.attachment.count({ where: { organizationId: fixture.organizationId } }), 0)
  } finally { await fixture.teardown() }
})
