import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import test from 'node:test'
import Fastify from 'fastify'

import type { AuthorizedActionContext } from '@nessie/schemas'

import { registerEmailMediaRoutes } from '../src/routes/email-media.js'
import type { RouteDeps } from '../src/routes/types.js'
import { emailMediaPersonForRequest } from '../src/services/email-media.js'
import { EmailMediaError } from '@nessie/team-admin/email-media'
import { registerApiErrorHandler } from '../src/lib/error-handler.js'
import { sendApiError } from '../src/lib/api.js'

const org = '11111111-1111-4111-8111-111111111111'
const user = '22222222-2222-4222-8222-222222222222'
const team = '33333333-3333-4333-8333-333333333333'
const imageId = '44444444-4444-4444-8444-444444444444'
const attachment = '55555555-5555-4555-8555-555555555555'
const url = 'https://example.test/video'
const origin = 'https://nessie.test'
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4zxDwHwAFoAJPtrD2LgAAAABJRU5ErkJggg==', 'base64')
const actor: AuthorizedActionContext = { actor: { actorId: user, actorType: 'user', roles: [] },
  actionContext: { requestId: 'test-email-media' }, tenant: { organizationId: org, teamId: team } }

test('only a direct person request supplies its context for document sharing', () => {
  assert.equal(emailMediaPersonForRequest(actor)?.actorContext, actor)
  assert.equal(emailMediaPersonForRequest({
    ...actor, actionContext: { ...actor.actionContext, agentCredentialId: 'paired-mcp' },
  }), undefined)
})

test('the global API handler reports an email media refusal as a 409', async (t) => {
  const app = Fastify()
  t.after(() => app.close())
  registerApiErrorHandler(app)
  const refusals = [{ code: 'EMAIL_PICTURE_UNAVAILABLE' as const, attachmentId: attachment }]
  app.get('/', () => { throw new EmailMediaError(refusals) })
  const response = await app.inject({ url: '/' })
  assert.equal(response.statusCode, 409)
  assert.deepEqual(response.json().error.details.refusals, refusals)
})

test('preview requires a person and a permitted origin, then stores a bounded picture as their upload', async (t) => {
  const app = Fastify()
  t.after(() => app.close())
  let mode: 'anonymous' | 'agent' | 'user' = 'anonymous'
  let limited = false
  const fetched: string[] = []
  const uploaded: unknown[] = []
  registerEmailMediaRoutes(app, {
    config: { mode: 'local' }, allowedCorsOrigins: new Set([origin]),
    requireActorContext: (_request, reply) => {
      if (mode !== 'anonymous') return actor
      sendApiError(reply, 401, 'UNAUTHORIZED', 'Authentication required')
      return null
    },
    requireUserActor: (_actor, reply) => {
      if (mode === 'user') return true
      sendApiError(reply, 403, 'FORBIDDEN', 'A person is required')
      return false
    },
    parseHeaderValue: (value) => typeof value === 'string' ? value : value?.[0],
    isJsonContentType: () => true,
    rateLimiter: { guard: async () => limited ? { allowed: false, retryAfterSeconds: 60 } : { allowed: true } },
    fileService: { store: async ({ organizationId, uploaderId, mime }: { organizationId: string; uploaderId: string;
      mime: string }) => {
      uploaded.push({ organizationId, uploaderId, mime })
      return { attachment: { id: attachment } }
    } },
  } as RouteDeps, async (address) => {
    fetched.push(String(address))
    if (String(address) === url) return new Response(
      '<head><meta content="/preview.png" property="og:image"><meta property="og:title" content="A &amp; B"></head>',
      { headers: { 'content-type': 'text/html' } })
    if (String(address) === 'https://example.test/preview.png') {
      return new Response(new Uint8Array(png), { headers: { 'content-type': 'image/png' } })
    }
    return new Response('<html></html>', { headers: { 'content-type': 'text/html' } })
  })
  const post = (link = url, from = origin) => app.inject({ method: 'POST', url: '/api/email-media/link-preview',
    payload: { url: link }, headers: { origin: from } })
  assert.equal((await post()).statusCode, 401)
  mode = 'agent'
  assert.equal((await post()).statusCode, 403)
  mode = 'user'
  assert.equal((await post(url, 'https://untrusted.test')).statusCode, 403)
  assert.deepEqual(fetched, [])
  assert.deepEqual((await post()).json().data, { attachmentId: attachment, title: 'A & B' })
  assert.deepEqual(fetched, [url, 'https://example.test/preview.png'])
  assert.deepEqual(uploaded, [{ organizationId: org, uploaderId: user, mime: 'image/png' }])
  assert.equal((await post('https://example.test/no-preview')).statusCode, 422)
  assert.equal(uploaded.length, 1)
  const before = fetched.length
  limited = true
  const throttled = await post()
  assert.equal(throttled.statusCode, 429)
  assert.equal(throttled.headers['retry-after'], '60')
  assert.equal(fetched.length, before)
})

test('the public mirror serves only the frozen rendition and has one 404 for every missing picture', async (t) => {
  const app = Fastify()
  t.after(() => app.close())
  let available = false
  registerEmailMediaRoutes(app, {
    prisma: { emailBodyImage: { findUnique: async ({ where }: { where: { id: string } }) =>
      where.id === imageId ? { mime: 'image/png', sizeBytes: png.length, organizationId: org,
        renditionAttachmentId: attachment } : null } },
    fileService: { openStream: async (id: string, organizationId: string) => {
      assert.equal(id, attachment)
      assert.equal(organizationId, org)
      return available ? { attachment: { mime: 'image/png', sizeBytes: BigInt(png.length) },
        stream: Readable.from([png]) } : null
    } },
  } as unknown as RouteDeps)
  const get = (id: string) => app.inject({ method: 'GET', url: `/api/email-media/images/${id}` })
  for (const id of ['not-a-uuid', attachment, imageId]) {
    const missing = await get(id)
    assert.equal(missing.statusCode, 404)
    assert.equal(missing.body, '')
  }
  available = true
  const published = await get(imageId)
  assert.equal(published.statusCode, 200)
  assert.equal(published.headers['content-type'], 'image/png')
  assert.deepEqual(published.rawPayload, png)
})
