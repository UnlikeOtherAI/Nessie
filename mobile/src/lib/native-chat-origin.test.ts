import assert from 'node:assert/strict'
import test from 'node:test'
import { nativeChatApiOrigin } from './native-chat-origin'

test('uses the installed API audience for hosted, same-origin and self-hosted chat', () => {
  assert.equal(nativeChatApiOrigin('https://app.nessie.works/channels'), 'https://api.nessie.works')
  assert.equal(nativeChatApiOrigin('https://family.nessie.works/app'), 'https://api.nessie.works')
  assert.equal(nativeChatApiOrigin('http://127.0.0.1:5655'), 'http://127.0.0.1:5655')
  assert.equal(nativeChatApiOrigin('https://admin.example', 'https://api.example'), 'https://api.example')
  assert.equal(nativeChatApiOrigin('http://work.example'), undefined)
  for (const value of ['https://user@api.example', 'https://api.example/prefix', 'http://other.example', 'invalid']) {
    assert.equal(nativeChatApiOrigin('https://admin.example', value), undefined)
  }
})
