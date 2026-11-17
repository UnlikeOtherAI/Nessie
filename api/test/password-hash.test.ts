import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hashPassword, verifyPassword } from '../src/auth/password.js'

test('verifyPassword accepts the right password and rejects a wrong one', async () => {
  const stored = await hashPassword('correct horse')
  assert.equal(await verifyPassword('correct horse', stored), true)
  assert.equal(await verifyPassword('wrong horse', stored), false)
})

test('verifyPassword rejects every password when the stored hash is malformed', async () => {
  const stored = await hashPassword('correct horse')
  const [prefix, salt, key = ''] = stored.split('$')
  assert.equal(key.length, 128)
  const malformed = [
    `${prefix}$${salt}$zz`,
    `${prefix}$${salt}$not-hex-at-all`,
    `${prefix}$${salt}$${key.slice(0, 64)}`,
    `${prefix}$${salt}$${key}0`,
    `${prefix}$${salt}$${key}$extra`,
    `${prefix}$$${key}`,
    `bcrypt$${salt}$${key}`,
    '',
  ]
  for (const hash of malformed) {
    assert.equal(await verifyPassword('anything', hash), false, hash)
    assert.equal(await verifyPassword('', hash), false, hash)
    assert.equal(await verifyPassword('correct horse', hash), false, hash)
  }
})
