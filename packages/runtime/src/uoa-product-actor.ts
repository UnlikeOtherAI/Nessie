import { sign, type KeyObject } from 'node:crypto'

export type UoaProductActorSettings = { actorIssuer: string; actorKey: KeyObject; actorKeyId: string }
export type UoaProductActorSubject = {
  organizationId: string; teamId: string; tokenVersion: number; userId: string
}
const encode = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url')

/** One endpoint-bound RS256 human assertion, shared by the API and runtime. */
export const signUoaProductActor = (
  settings: UoaProductActorSettings, subject: UoaProductActorSubject,
  audience: string, nowSeconds: number, jti: string, nativeScope?: Readonly<Record<string, unknown>>,
): string => {
  const input = `${encode({ alg: 'RS256', kid: settings.actorKeyId, typ: 'JWT' })}.${encode({
    iss: settings.actorIssuer, aud: audience, sub: subject.userId, product: 'nessie',
    organisation_id: subject.organizationId, team_id: subject.teamId, tv: subject.tokenVersion,
    iat: nowSeconds, exp: nowSeconds + 45, jti,
    ...(nativeScope ? { native_scope: nativeScope } : {}),
  })}`
  return `${input}.${sign('RSA-SHA256', Buffer.from(input), settings.actorKey).toString('base64url')}`
}
