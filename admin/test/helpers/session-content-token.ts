import type { MeResponse } from '@nessie/schemas'

export const contentSessionId = '22222222-2222-4222-8222-000000000009'

/** Unsigned presentation fixture; it cannot admit an API or database operation. */
export const sessionContentToken = (
  me: MeResponse,
  options: { sessionId?: string; generation?: string; rotation?: number } = {},
): string => {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    sub: me.user.id, org: me.context.organizationId, proj: me.context.projectId, team: me.context.teamId,
    sid: options.sessionId ?? contentSessionId, sg: options.generation ?? '0', iat: options.rotation ?? 1,
  })}.presentation-fixture`
}
