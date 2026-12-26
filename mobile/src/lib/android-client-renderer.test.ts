import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  installClientRenderer, releaseClientRenderer, type ClientRendererModule,
} from './android-client-renderer.android'

const rendererPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../modules/nessie-chat/ios/ClientsRenderer.generated.js',
)
const rendererSource = readFileSync(rendererPath, 'utf8')

test('the native newsletter editor uses the bundled catalogue and rejects unknown operations', () => {
  let handle!: Parameters<ClientRendererModule['addListener']>[1]
  let response = ''
  let removed = false
  let sourceReads = 0
  const stop = installClientRenderer({
    clientBlockId: randomUUID,
    clientRendererSource: () => { sourceReads += 1; return rendererSource },
    addListener(_event, fn) { handle = fn; return { remove: () => { removed = true } } },
    clientRenderReply(id, reply) { assert.equal(id, 'one'); response = reply },
  })
  function request(action: string, ...args: unknown[]) {
    handle({ action, args: JSON.stringify(args), id: 'one' })
    return JSON.parse(response).value
  }
  assert.equal(sourceReads, 0)
  const words = Object.fromEntries(['heading', 'text', 'answer', 'button', 'caption', 'label', 'month', 'name',
    'question', 'role', 'itemCaption', 'itemHeading'].map(key => [key, key]))
  const catalogue = request('catalogue', words)
  assert.equal(sourceReads, 1)
  assert.ok(Object.keys(catalogue.settings).length > 15)
  for (const type of Object.keys(catalogue.settings)) assert.equal(catalogue.fresh[type].type, type)
  const document = request('layoutDocument', catalogue.layouts[0], words)
  assert.equal(sourceReads, 1)
  releaseClientRenderer()
  assert.equal(request('designerChange', { document, subject: '', previewText: '' }, { op: 'invalid' }).ok, false)
  assert.equal(sourceReads, 2)
  const page = request('emailCanvas', document, { hasLogo: false, language: 'en-GB', postalAddress: '', teamName: 'Acme' })
  assert.equal(page.blocks.length, document.content.length)
  assert.equal(request('constructor'), undefined)
  const form = { id: randomUUID(), accepting: true, language: 'cs', style: 'classic', title: 'A < B',
    brandName: 'Acme', description: 'A & B', buttonLabel: '', successMessage: '', challenge: null,
    fields: [{ help: '', kind: 'email', label: 'Email', options: [], required: true, tag: 'EMAIL' }] }
  for (const action of ['contact', 'signup']) {
    const result = request(action, form, { api: 'https://api.example.test', admin: 'https://team.example.test' })
    assert.match(result.preview, /A &lt; B/)
    assert.ok(result.embedCode.includes('https://api.example.test'))
    assert.ok(result.assistantBrief.includes(result.pageURL))
  }
  stop?.()
  assert.equal(removed, true)
})
