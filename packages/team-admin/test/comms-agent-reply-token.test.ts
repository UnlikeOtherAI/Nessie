import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { redactDetectedSecrets } from '@nessie/schemas'
import { decodeClientsReplyToken, encodeClientsReplyToken } from '../src/comms-agent-reply-token.js'

const receipt = () => ({ c: randomUUID(), s: randomUUID(), m: randomUUID(), r: 12, f: 8 })

test('a public reply receipt survives credential scanning without exposing adjacent secrets', () => {
  const fields = receipt()
  const token = encodeClientsReplyToken(fields)
  const credential = ['sk', 'live', '1234567890abcdefghijklmnop'].join('_')
  const output = `Customer message: api_key=${credential}\nreplyToken: ${token}`
  const scanned = redactDetectedSecrets(redactDetectedSecrets(output))
  assert.ok(scanned.endsWith(`replyToken: ${token}`))
  assert.equal(scanned.includes(credential), false)
  assert.deepEqual(decodeClientsReplyToken(token), fields)
  const legacy = Buffer.from(JSON.stringify(fields)).toString('base64url')
  assert.notEqual(redactDetectedSecrets(legacy), legacy,
    'the previously opaque receipt is masked before a model can use it')
  assert.deepEqual(decodeClientsReplyToken(legacy), fields,
    'already frozen approval arguments and crash checkpoints survive a rollout')
})

test('collective receipts retain exact source fences across threads through credential scanning', () => {
  const fields = receipt()
  const explicit = { ...fields, e: [fields.m, randomUUID()], x: [
    { c: fields.c, s: fields.s, r: fields.r, f: fields.f },
    { c: randomUUID(), s: randomUUID(), r: 3, f: 2 },
  ] }
  const token = encodeClientsReplyToken(explicit)
  assert.deepEqual(decodeClientsReplyToken(redactDetectedSecrets(token)), explicit)
  assert.equal(decodeClientsReplyToken(token + ':' + fields.c), null)
  assert.equal(decodeClientsReplyToken(token.replace(`:${fields.r}:${fields.f}:2:`, ':13:8:2:')), null,
    'the reply target must carry the same fence as its source map')
})

test('versioned receipts reject malformed fields, extra data and noncanonical revisions', () => {
  const fields = receipt()
  const prefix = `clients-reply:v1:${fields.c}:${fields.s}:${fields.m}`
  for (const value of [
    `${prefix}:0:8`, `${prefix}:-1:8`, `${prefix}:1.5:8`, `${prefix}:1e1:8`,
    `${prefix}:01:8`, `${prefix}:1:08`, `${prefix}:1:`, `${prefix}:1:8:extra`,
    `${prefix}:1:8\n`, `${prefix}:1:8 `.trimStart(), `${prefix}:NaN:8`,
    prefix.replace(fields.c, 'foreign-customer') + ':1:8',
    encodeClientsReplyToken(fields).replace(':v1:', ':v2:'), '••••••••••••',
  ]) assert.equal(decodeClientsReplyToken(value), null)
})


test('explicit email receipts bind an older target and exactly the covered messages', () => {
  const fields = receipt()
  const explicit = { ...fields, e: [fields.m, randomUUID(), randomUUID()] }
  const token = encodeClientsReplyToken(explicit)
  assert.deepEqual(decodeClientsReplyToken(redactDetectedSecrets(token)), explicit)
  assert.equal(decodeClientsReplyToken(token + ':' + fields.m), null, 'duplicate coverage is invalid')
  assert.equal(decodeClientsReplyToken(token.replace(':' + fields.m + ':', ':' + randomUUID() + ':')), null,
    'coverage must include the threaded target')
})
