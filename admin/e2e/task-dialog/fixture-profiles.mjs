import { MeResponseSchema } from '@nessie/schemas'

const profile = teamId => MeResponseSchema.parse({
  auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local-bootstrap' },
  context: {
    bootstrapMode: false, channelId: null, organizationId: '10000000-0000-4000-8000-000000000001',
    projectId: '10000000-0000-4000-8000-000000000002', teamId,
  },
  session: { issuedAt: '2026-09-20T09:00:00.000Z', sessionId: '90000000-0000-4000-8000-000000000001' },
  user: {
    displayName: 'Ondřej Rafaj', email: 'ondrej@example.test', id: '20000000-0000-4000-8000-000000000001',
    roleIds: ['owner'],
  },
})
export const first = profile('90000000-0000-4000-8000-000000000002')
export const sibling = profile('90000000-0000-4000-8000-000000000003')
