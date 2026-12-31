import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { UndeliverableRecipientError } from '@nessie/team-admin'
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
        url: '/api/v1/comms/gmail/drafts/33333333-3333-4333-8333-333333333333/send', payload: {} })
      assert.equal(response.statusCode, 403, response.body)
    } finally { await app.close() }
  })
}

test('a direct Gmail Send names the domain that cannot receive the email', async () => {
  const domains = [{ domain: 'exmaple.org', problem: 'missing' as const }]
  const app = Fastify()
  registerGmailDraftRoutes(app, {
    prisma: { gmailDraftAction: { findFirst: async () => { throw new UndeliverableRecipientError(domains) } } },
    requireActorContext: () => ({ actor: { actorType: 'user', actorId: 'owner' },
      tenant: { organizationId: 'org', teamId: 'team' }, actionContext: {} }),
    requireUserActor: () => true,
  } as never)
  try {
    const response = await app.inject({ method: 'POST',
      url: '/api/v1/comms/gmail/drafts/33333333-3333-4333-8333-333333333333/send', payload: {} })
    assert.equal(response.statusCode, 422, response.body)
    const { error } = response.json()
    assert.deepEqual([error.code, error.details], ['RECIPIENT_DOMAIN_UNREACHABLE', { domains }])
  } finally { await app.close() }
})

test('the Mail account Gmail Send route also refuses agent-credential authority', async () => {
  const { registerConnectedMailRoutes } = await import('../src/routes/connected-mail.js')
  const app = Fastify()
  registerConnectedMailRoutes(app, {
    prisma: {}, requireActorContext: () => ({ actor: { actorType: 'user', actorId: 'owner' },
      tenant: { organizationId: 'org', teamId: 'team' }, actionContext: { agentCredentialId: 'credential' } }),
    requireUserActor: () => true, config: { mode: 'hosted' },
    allowedCorsOrigins: new Set(['https://app.example.test']), parseHeaderValue: (value: string) => value,
    isJsonContentType: () => true,
  } as never)
  try {
    const response = await app.inject({ method: 'POST', headers: { origin: 'https://app.example.test' },
      url: '/api/v1/comms/mail/accounts/gmail/22222222-2222-4222-8222-222222222222/send',
      payload: { draftId: '33333333-3333-4333-8333-333333333333', expectedFingerprint: 'fingerprint' } })
    assert.equal(response.statusCode, 403, response.body)
    assert.equal(response.json().error.code, 'USER_REQUIRED', 'the human-send guard must own the refusal')
  } finally { await app.close() }
})
