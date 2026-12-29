import assert from 'node:assert/strict'
import { test } from 'node:test'
import { copyDocumentLink, pageLink } from '../src/lib/document-link'
import { configureTeamPath } from '../src/lib/team-path'
import { DocumentLinkShareError, shareDocumentLink } from '../src/lib/share-document-link'

test('document links retain the selected team and contain no session credentials', () => {
  configureTeamPath('/hotel')
  assert.equal(pageLink('space', 'page', false), '/hotel/knowledge-base/spaces/space?pageId=page')
  assert.equal(pageLink('space', 'folder', true), '/hotel/knowledge-base/spaces/space?folder=folder')
  configureTeamPath('')
})

test('Copy link waits for the browser and handles denied or unavailable clipboard access', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const browser: { clipboard?: { writeText: (value: string) => Promise<void> } } = {}
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: browser })
  configureTeamPath('/hotel')
  try {
    assert.equal(await copyDocumentLink('space', 'doc', false), false)
    browser.clipboard = { writeText: async () => { throw new Error('Permission denied') } }
    assert.equal(await copyDocumentLink('space', 'doc', false), false)
    let complete!: () => void
    let address = ''
    const pending = new Promise<void>(resolve => { complete = resolve })
    browser.clipboard = { writeText: value => { address = value; return pending } }
    const result = copyDocumentLink('space', 'folder', true)
    assert.equal(address, '/hotel/knowledge-base/spaces/space?folder=folder')
    assert.equal(await Promise.race([result, Promise.resolve('pending')]), 'pending')
    complete()
    assert.equal(await result, true)
  } finally {
    configureTeamPath('')
    if (previous) Object.defineProperty(globalThis, 'navigator', previous)
    else Reflect.deleteProperty(globalThis, 'navigator')
  }
})

test('native sharing requires capability and matching successful acknowledgement', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const host = Object.assign(new EventTarget(), {
    __nessieNativeShell: { linkShare: false },
    ReactNativeWebView: { postMessage: (_data: string) => undefined },
  })
  Object.defineProperty(globalThis, 'window', { configurable: true, value: host })
  try {
    await assert.rejects(shareDocumentLink('Document', 'https://nessie.works/document'),
      error => error instanceof DocumentLinkShareError && error.code === 'unsupported')
    host.__nessieNativeShell.linkShare = true
    const messages: Record<string, string>[] = []
    host.ReactNativeWebView.postMessage = data => {
      const message = JSON.parse(data)
      messages.push(message)
      host.dispatchEvent(new CustomEvent('nessie:native-link-share-result', {
        detail: { id: 'wrong-id', outcome: 'failed' },
      }))
      host.dispatchEvent(new CustomEvent('nessie:native-link-share-result', {
        detail: { id: message.id, outcome: 'opened' },
      }))
    }
    assert.equal(await shareDocumentLink('Document', 'https://nessie.works/document'), 'shared')
    assert.equal(messages[0]?.title, 'Document')
    assert.equal(messages[0]?.type, 'nessie:share-link')
    host.ReactNativeWebView.postMessage = data => host.dispatchEvent(new CustomEvent('nessie:native-link-share-result', {
      detail: { id: JSON.parse(data).id, outcome: 'dismissed' },
    }))
    assert.equal(await shareDocumentLink('Document', 'https://nessie.works/document'), 'dismissed')
    host.ReactNativeWebView.postMessage = data => host.dispatchEvent(new CustomEvent('nessie:native-link-share-result', {
      detail: { id: JSON.parse(data).id, outcome: 'failed' },
    }))
    await assert.rejects(shareDocumentLink('Document', 'https://nessie.works/document'), DocumentLinkShareError)
    host.ReactNativeWebView.postMessage = () => undefined
    const controller = new AbortController()
    const pending = shareDocumentLink('Document', 'https://nessie.works/document', controller.signal)
    controller.abort()
    await assert.rejects(pending, { name: 'AbortError' })
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else Reflect.deleteProperty(globalThis, 'window')
  }
})
