import assert from 'node:assert/strict'
import { get } from 'node:http'
import test from 'node:test'
import { connect } from 'node:net'
import { once } from 'node:events'
import { startGrantIntake, validatedGrant } from './intake.mjs'

const origin = 'https://app.example.test'
const token = Buffer.alloc(32, 7).toString('base64url')
const post = (url, body, headers = {}) => fetch(url, { method: 'POST', body,
  headers: { Origin: new URL(url).origin, 'Content-Type': 'application/x-www-form-urlencoded', ...headers } })

test('intake accepts only an opaque code or exact app-bound debug JSON', () => {
  assert.equal(validatedGrant(token, origin), token)
  assert.equal(validatedGrant(JSON.stringify({ url: origin, token }), origin), token)
  for (const value of [JSON.stringify({ url: origin, token, claims: {} }), '{}', 'private invalid grant',
    JSON.stringify({ url: `${origin}/login`, token }), JSON.stringify({ url: 'https://other.test', token })]) {
    assert.throws(() => validatedGrant(value, origin), (error) => !error.message.includes(value))
  }
})

test('loopback form is no-store, refuses foreign origins and accepts one grant only', async () => {
  const intake = await startGrantIntake({ origin })
  try {
    const form = await fetch(intake.url)
    assert.equal(form.status, 200)
    assert.equal(form.headers.get('cache-control'), 'no-store')
    assert.match(form.headers.get('content-security-policy'), /frame-ancestors 'none'/)
    const wrongHost = await new Promise((resolve, reject) => {
      get(intake.url, { headers: { Host: 'rebound.example.test' } }, (response) => {
        response.resume(); resolve(response.statusCode)
      }).on('error', reject)
    })
    assert.equal(wrongHost, 404)
    assert.equal((await post(intake.url, `grant=${token}`, { Origin: 'https://other.test' })).status, 403)
    assert.equal((await post(intake.url, `grant=${token}&extra=1`)).status, 400)
    assert.equal((await post(intake.url, `grant=${token}`)).status, 200)
    assert.equal(await intake.grant, token)
    const repeat = await post(intake.url, `grant=${token}`)
    assert.equal(repeat.status, 410)
    assert.ok(!(await repeat.text()).includes(token))
    assert.equal((await fetch(`${new URL(intake.url).origin}/wrong`)).status, 404)
  } finally { await intake.close() }
})

test('an unused intake expires without returning submitted or browser state', async () => {
  const intake = await startGrantIntake({ origin, timeoutMs: 20 })
  await assert.rejects(intake.grant, { message: 'INTAKE_EXPIRED' })
  await intake.close()
})

test('successful transfer flushes HTTP 200 and closes an owned speculative TCP socket within a bound', async () => {
  const intake = await startGrantIntake({ origin })
  const socket = connect({ host: '127.0.0.1', port: Number(new URL(intake.url).port) })
  let deadline
  try {
    await once(socket, 'connect')
    const closed = once(socket, 'close')
    const transferred = intake.grant.then(async (value) => { assert.equal(value, token); await intake.close() })
    const response = await post(intake.url, `grant=${token}`)
    assert.equal(response.status, 200)
    assert.equal(await response.text(), 'Transferred. Close this tab.')
    await Promise.race([Promise.all([transferred, closed]), new Promise((_, reject) => {
      deadline = setTimeout(() => reject(new Error('INTAKE_SHUTDOWN_NOT_BOUNDED')), 5_000)
      deadline.unref()
    })])
    await intake.close()
    assert.equal(socket.destroyed, true)
  } finally { clearTimeout(deadline); socket.destroy(); await intake.close() }
})
