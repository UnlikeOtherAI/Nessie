import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { isHtmlFilePage, readHtmlSource } from '../src/html-source.js'

const store = (bytes: Buffer, attachment: { filename?: string; mime?: string; sizeBytes?: number } = {}) => {
  const state = { destroyed: false }
  return { state, openStream: async () => {
    const stream = Readable.from([bytes.subarray(0, 5), bytes.subarray(5)])
    const destroy = stream.destroy.bind(stream)
    stream.destroy = (...args) => { state.destroyed = true; return destroy(...args) }
    return { attachment: { filename: attachment.filename ?? 'home.html', mime: attachment.mime ?? 'text/html',
      sizeBytes: BigInt(attachment.sizeBytes ?? bytes.length) }, stream }
  } }
}
const read = (source: ReturnType<typeof store>, maxBytes = 1024) => readHtmlSource(source, 'attachment', 'org', maxBytes)
const html = Buffer.from('<!doctype html><meta charset="utf-8"><p>Žluťoučký kůň</p>')

test('a UTF-8 HTML upload is read whole and its stream is closed', async () => {
  const source = store(html)
  const result = await read(source)
  assert.ok(!('refused' in result))
  assert.deepEqual(result.bytes, html)
  assert.equal(result.textStart, 0)
  assert.equal(result.filename, 'home.html')
  assert.equal(source.state.destroyed, true)
})

test('text starts after a byte order mark, which stays in the bytes', async () => {
  const bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), html])
  const result = await read(store(bytes))
  assert.ok(!('refused' in result))
  assert.equal(result.textStart, 3)
  assert.equal(result.bytes.toString('utf8', result.textStart), html.toString('utf8'))
})

test('an .html file stored without a type is still HTML', async () => {
  const result = await read(store(html, { mime: 'application/octet-stream', filename: 'Home.HTM' }))
  assert.ok(!('refused' in result))
})

test('other encodings and other formats are refused, never converted', async () => {
  const refusals = await Promise.all([
    read(store(html, { mime: 'text/html; charset=windows-1250' })),
    read(store(Buffer.from('<meta charset="iso-8859-2"><p>x</p>'))),
    read(store(Buffer.from([0x3c, 0x70, 0x3e, 0xe9, 0x3c, 0x2f, 0x70, 0x3e]))),
    read(store(Buffer.from('<p>a\u0000b</p>'))),
    read(store(html, { mime: 'application/pdf', filename: 'home.pdf' })),
    read(store(html, { mime: 'not a type' })),
  ])
  assert.deepEqual(refusals, Array.from({ length: 6 }, () => ({ refused: 'not_utf8_html' })))
})

test('a file over the limit, a missing file and a short read are each named', async () => {
  assert.deepEqual(await read(store(html), 10), { refused: 'too_large' })
  assert.deepEqual(await readHtmlSource({ openStream: async () => null }, 'a', 'o', 1024), { refused: 'unavailable' })
  assert.deepEqual(await read(store(html, { sizeBytes: html.length + 4 })), { refused: 'length_mismatch' })
  assert.deepEqual(await read(store(html, { sizeBytes: html.length - 4 })), { refused: 'length_mismatch' })
})

test('only an uploaded file with an HTML name is an HTML file page', () => {
  assert.equal(isHtmlFilePage({ kind: 'file', title: 'Landing.HTML' }), true)
  assert.equal(isHtmlFilePage({ kind: 'file', title: 'draft.htm' }), true)
  assert.equal(isHtmlFilePage({ kind: 'file', title: 'notes.html.md' }), false)
  assert.equal(isHtmlFilePage({ kind: 'page', title: 'about.html' }), false)
  assert.equal(isHtmlFilePage({ kind: 'package', title: 'site.html' }), false)
})
