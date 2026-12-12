import assert from 'node:assert/strict'
import test from 'node:test'
import { DOCUMENT_PUBLIC_LINK_PATHS } from '@nessie/schemas'
import { projectSharedMarkdown } from '../src/document-public-link-content.js'

const pictureId = '9d2a3694-cc38-4f7f-812e-4d253bf40e2f'
const absentId = 'e2e89b43-4e5d-4264-aaa6-798a0f3d5d2e'
const src = '/api/attachments/' + pictureId

test('public Markdown rewrites rendered attachment images and makes private links text', () => {
  const code = '~~~md\n![Hidden](/api/attachments/' + absentId + ')\n~~~'
  const body = [
    '![Visible][picture]', '[picture]: ' + src, '[Private](/documents/space/page)',
    '![Tracking](https://outside.test/pixel.png)', code,
  ].join('\n\n')
  const output = projectSharedMarkdown(body, 'example-token')
  assert.deepEqual([...output.attachmentIds], [pictureId])
  assert.ok(output.markdown.includes(DOCUMENT_PUBLIC_LINK_PATHS.attachment('example-token', pictureId)))
  assert.ok(output.markdown.includes('Private'))
  assert.ok(!output.markdown.includes('/documents/space/page'))
  assert.ok(!output.markdown.includes('outside.test'))
})

test('public Markdown reads stored rich text without exposing its raw HTML', () => {
  const output = projectSharedMarkdown('<p><img alt="Photo" src="' + src + '"></p>', 'example-token')
  assert.deepEqual([...output.attachmentIds], [pictureId])
  assert.match(output.markdown, /^!\[Photo\]/)
})
