import assert from 'node:assert/strict'
import { get } from 'node:http'
import test from 'node:test'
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
