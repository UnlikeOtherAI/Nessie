import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import websocket from '@fastify/websocket'
import { createT3SessionGatewayIngress, registerT3SessionGateway } from '../src/services/t3-session-gateway/index.js'
import type { RouteDeps } from '../src/routes/types.js'
import { base, protocolHeaders } from './support/t3-session-wire.js'

test('production ingress rejects absent credentials before consulting any authority or broker service', async t => {
  let serviceCalls = 0
  // This dependency can only refuse. No fixture credential, principal, grant or
  // binding substitutes for the production authentication/broker constructors.
  const unavailable = new Proxy({}, { get: () => {
    serviceCalls++
    throw new Error('Unexpected service call before credential parsing')
  } })
  const deps = { prisma: unavailable, humanAuthority: unavailable, encryptionKeyRing: unavailable,
    config: { mode: 'hosted', api: { publicUrl: 'https://api.nessie.test' } },
  } as unknown as RouteDeps
  const app = Fastify()
  await app.register(websocket)
  registerT3SessionGateway(app, createT3SessionGatewayIngress(deps))
  t.after(() => app.close())
  for (const path of ['/api/orchestration/shell', '/api/orchestration/threads/opaque/history']) {
    for (const authorization of [undefined, 'Bearer', 'Bearer token extra']) {
      const response = await app.inject({ url: `${base}${path}`, headers: {
        ...protocolHeaders, ...(authorization ? { authorization } : {}),
        host: 'attacker.test', 'x-forwarded-host': 'attacker.test', 'x-forwarded-proto': 'http',
      } })
      assert.equal(response.statusCode, 401)
      assert.equal(response.json()._tag, 'EnvironmentAuthInvalidError')
      assert.equal(Object.hasOwn(response.json(), 'data'), false)
      assert.equal(response.headers['cache-control'], 'no-store')
    }
  }
  const socket = await app.inject({ url: `${base}/ws?orchestrationProtocol=2`,
    headers: { upgrade: 'websocket', connection: 'upgrade', 'sec-websocket-version': '13',
      'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==' } })
  assert.equal(socket.statusCode, 401)
  assert.equal(socket.json()._tag, 'EnvironmentAuthInvalidError')
  assert.equal(serviceCalls, 0)
})

test('production ingress refuses an unconfigured public origin without trusting forwarded headers', async t => {
  const deps = { config: { mode: 'hosted', api: {} } } as unknown as RouteDeps
  const app = Fastify()
  await app.register(websocket)
  registerT3SessionGateway(app, createT3SessionGatewayIngress(deps))
  t.after(() => app.close())
  const response = await app.inject({ url: `${base}/api/orchestration/shell`, headers: {
    ...protocolHeaders, host: 'attacker.test', 'x-forwarded-host': 'attacker.test',
    'x-forwarded-proto': 'https',
  } })
  assert.equal(response.statusCode, 500)
  assert.equal(response.json()._tag, 'EnvironmentInternalError')
  assert.equal(response.body.includes('attacker.test'), false)
})
