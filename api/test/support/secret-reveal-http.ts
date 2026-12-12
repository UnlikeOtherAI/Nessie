import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import * as Sentry from '@sentry/node'
import { PrismaClient } from '@prisma/client'

import { makeRevealWorld, PASSWORD, revealApp } from './secret-reveal-world.js'

/**
 * The reveal flow over a real HTTP server, with the server's error reporting
 * on: a wrong password, a refused reveal, a refused write that carries a value
 * and a shown value. Used by the error-reporting test and its control.
 */

export const exerciseRevealOverHttp = async (envelopes: string[]) => {
  const prisma = new PrismaClient()
  const world = await makeRevealWorld(prisma)
  const app = revealApp(prisma, world, { errorReporting: true })
  const address = await app.app.listen({ host: '127.0.0.1', port: 0 })
  const value = `obviously-fake-${randomUUID()}`
  const wrong = `wrong-password-${randomUUID()}`
  const post = async (path: string, body: unknown, userId = world.owner) => {
    app.as(userId)
    const response = await fetch(`${address}${path}`, { body: JSON.stringify(body),
      headers: { 'content-type': 'application/json' }, method: 'POST' })
    return { status: response.status, text: await response.text() }
  }
  const created = await post('/api/v1/workflows/secrets', { name: 'REPORT_PROBE', scopeId: world.parentsProjectId,
    scopeType: 'project', value: `create-${value}` })
  assert.equal(created.status, 201, created.text)
  const reference = (JSON.parse(created.text) as { data: { reference: string } }).data.reference
  assert.equal((await post('/api/v1/workflows/secrets/reveal-verification', { currentPassword: wrong })).status, 403)
  assert.equal((await post('/api/v1/workflows/secrets/reveal-verification', { currentPassword: PASSWORD })).status, 200)
  assert.equal((await post(`/api/v1/workflows/secrets/${reference}/rotate`, { value })).status, 200)
  const shown = await post(`/api/v1/workflows/secrets/${reference}/reveal`, {})
  assert.ok(shown.text.includes(value), 'the person was shown the value')
  assert.equal((await post(`/api/v1/workflows/secrets/${reference}/reveal`, {}, world.member)).status, 403)
  // A failing write that carries a value in its body, reported as a 4xx.
  assert.equal((await post(`/api/v1/workflows/secrets/${reference}/rotate`, { value: `rotate-${value}`, extra: true })).status, 400)
  await app.app.close()
  await Sentry.flush(5_000)
  await prisma.$disconnect()
  assert.ok(envelopes.length >= 3, `the refusals were reported (${envelopes.length})`)
  return { value, wrong }
}
