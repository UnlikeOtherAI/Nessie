import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DEFAULT_DOCUMENT_PUBLIC_LINKS_SETTING, DocumentPublicLinksSettingSchema, SharedDocumentViewSchema,
} from '../document-public-link.js'

test('the shared document wire contract accepts older responses and optional branding', () => {
  const view = { title: 'Shared note', kind: 'document', viewer: 'markdown', mime: null, sizeBytes: null,
    organizationName: 'Example', updatedAt: '2026-11-21T12:00:00.000Z' }
  assert.deepEqual(SharedDocumentViewSchema.parse(view), view)
  assert.equal(SharedDocumentViewSchema.parse({ ...view, organizationLogoUrl: '/api/shared-documents/token/logo' })
    .organizationLogoUrl, '/api/shared-documents/token/logo')
  assert.equal(DocumentPublicLinksSettingSchema.parse(DEFAULT_DOCUMENT_PUBLIC_LINKS_SETTING), 'allowed')
  assert.equal(DocumentPublicLinksSettingSchema.safeParse(true).success, false)
})
