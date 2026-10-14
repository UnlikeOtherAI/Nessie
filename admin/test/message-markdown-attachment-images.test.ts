import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { MessageMarkdown } from '../src/components/features/channels/MessageMarkdown.js'

/**
 * `resolveAttachmentImages` swaps exactly one image form — the inline
 * attachment path — for the authed component, and nothing else. The authed
 * component renders its loading box on the server pass (no effect has run),
 * which is what these assertions read: the API path appears only as a data
 * attribute, never as an `<img src>`.
 */

const ID = '22222222-2222-4222-8222-222222222222'
const PATH = `/api/attachments/${ID}`

const render = (markdown: string, props: { allowRemoteImages?: boolean; resolveAttachmentImages?: boolean } = {}) =>
  renderToStaticMarkup(
    createElement(MessageMarkdown, { renderInlineText: (text: string) => text, ...props }, markdown),
  )

test('an inline attachment image is resolved through the authed component', () => {
  const html = render(`![shot](${PATH})`, { resolveAttachmentImages: true })
  assert.match(html, new RegExp(`data-attachment-src="${PATH}"`))
  assert.match(html, /class="admin-attachment-image-loading"/)
  assert.match(html, /aria-label="shot"/)
  assert.doesNotMatch(html, /<img[^>]*src="\/api\/attachments/, 'the API path never becomes an <img src>')
})

test('any other image renders exactly as it does without the prop', () => {
  for (const markdown of [
    '![remote](https://example.com/pic.png)',
    '![thumb](/api/attachments/22222222-2222-4222-8222-222222222222/thumbnail)',
    '![other](/api/files/abc)',
  ]) {
    assert.equal(render(markdown, { resolveAttachmentImages: true }), render(markdown), markdown)
    assert.doesNotMatch(render(markdown, { resolveAttachmentImages: true }), /data-attachment-src/)
  }
})

test('an authorized attachment is resolved by default while model and unknown external images stay inert', () => {
  const html = render(`![shot](${PATH})`)
  assert.match(html, new RegExp(`data-attachment-src="${PATH}"`))
  assert.doesNotMatch(html, /<img[^>]*src="\/api\/attachments/)
  const remote = render('![beacon](https://attacker.example/b.png)')
  assert.match(remote, /data-testid="blocked-remote-image"/)
  assert.doesNotMatch(remote, /<img|attacker\.example/)
})

test('known human-authored content may explicitly retain its remote preview', () => {
  const html = render('![picture](https://example.com/pic.png)', { allowRemoteImages: true })
  assert.match(html, /<img[^>]*src="https:\/\/example.com\/pic.png"/)
})

test('a reviewed image inventory owns its explicit renderer', () => {
  const html = renderToStaticMarkup(createElement(MessageMarkdown, {
    renderInlineText: (text: string) => text,
    renderImage: ({ src }: { src?: string }) => src === 'reviewed' ? createElement('span', null, 'Approved picture') : null,
  }, '![picture](reviewed)\n\n![blocked](https://attacker.example/b.png)'))
  assert.match(html, /Approved picture/)
  assert.doesNotMatch(html, /<img|attacker\.example/)
})

test('with remote images blocked, the attachment still resolves and the remote one stays inert', () => {
  const html = render(`![shot](${PATH})\n\n![beacon](https://attacker.example/b.png)`, {
    allowRemoteImages: false,
    resolveAttachmentImages: true,
  })
  assert.match(html, new RegExp(`data-attachment-src="${PATH}"`))
  assert.match(html, /data-testid="blocked-remote-image"/)
  assert.doesNotMatch(html, /attacker\.example/)
})
