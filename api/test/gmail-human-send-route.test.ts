import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { registerGmailDraftRoutes } from '../src/routes/gmail-drafts.js'

for (const kind of ['agent', 'agent_credential'] as const) {
  test(`direct Gmail Send refuses ${kind} authority before touching a draft`, async () => {
    const app = Fastify()
    registerGmailDraftRoutes(app, {
      prisma: {}, requireActorContext: () => ({ actor: { actorType: kind === 'agent' ? 'agent' : 'user' },
        actionContext: { ...(kind === 'agent_credential' ? { agentCredentialId: 'credential' } : {}) } }),
      requireUserActor: (_actor: unknown, reply: { code: (code: number) => { send: (body: unknown) => void } }) => {
        if (kind !== 'agent') return true
        reply.code(403).send({ error: 'User actor required' })
        return false
      },
    } as never)
    try {
      const response = await app.inject({ method: 'POST',
        url: '/api/gmail/drafts/33333333-3333-4333-8333-333333333333/send', payload: {} })
      assert.equal(response.statusCode, 403, response.body)
    } finally { await app.close() }
  })
}
