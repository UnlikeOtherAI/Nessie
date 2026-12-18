import assert from 'node:assert/strict'
import test from 'node:test'
import { NessieHelpResultSchema, type NessieHelpInput } from '@nessie/schemas'
import Fastify from 'fastify'

import { registerNessieHelpRoute } from '../src/routes/nessie-help.js'
import type { RouteDeps } from '../src/routes/types.js'

const serve = (signedIn: boolean) => {
  const asked: NessieHelpInput[] = []
  const app = Fastify()
  const requireActorContext = ((_request: unknown, reply: { code: (status: number) => { send: (body: unknown) => void } }) => {
    if (signedIn) return { actor: 'person' }
    reply.code(401).send({ error: 'unauthorized' })
    return null
  }) as unknown as RouteDeps['requireActorContext']
  registerNessieHelpRoute(app, { requireActorContext }, async (input) => {
    asked.push(input)
    return { language: 'cs', guideAvailable: true, guide: [], more: [], pages: [] }
  })
  return { app, asked }
}

test('a signed-in caller asks in words, for one section, or for everything', async () => {
  const { app, asked } = serve(true)
  const response = await app.inject({
    url: '/api/v1/identity/nessie-help', query: { query: 'jak přidám kolegyni', language: 'cs' },
  })
  assert.equal(response.statusCode, 200)
  assert.equal(NessieHelpResultSchema.parse(response.json().data).language, 'cs')
  assert.equal((await app.inject('/api/v1/identity/nessie-help?section=people%23invite-someone')).statusCode, 200)
  assert.equal((await app.inject('/api/v1/identity/nessie-help')).statusCode, 200)
  assert.deepEqual(asked, [
    { query: 'jak přidám kolegyni', language: 'cs' }, { section: 'people#invite-someone' }, {},
  ])
  await app.close()
})

test('nobody signed out is answered, and an unknown field is refused', async () => {
  const out = serve(false)
  assert.equal((await out.app.inject('/api/v1/identity/nessie-help?query=x')).statusCode, 401)
  assert.deepEqual(out.asked, [])
  await out.app.close()
  const { app, asked } = serve(true)
  assert.equal((await app.inject('/api/v1/identity/nessie-help?question=x')).statusCode, 400)
  assert.deepEqual(asked, [])
  await app.close()
})
