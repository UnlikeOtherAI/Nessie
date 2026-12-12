import { normalizeAdvertisingArguments } from './advertising-arguments.js'
import { randomUUID } from 'node:crypto'
import type { McpHttpSpec } from '@nessie/mcp-client'
import { createUoaSubjectAssertion, deepCrmArgumentsSha256, exchangeUoaDelegation,
  safeFetch, signWithUoaConfigKey, type UoaDelegatedIdentitySettings,
  type UoaSubjectAssertionIdentity } from '@nessie/runtime'

export const ADGOES_ORIGIN = 'https://app.adgoes.live'
export const ADGOES_MCP = ADGOES_ORIGIN + '/mcp'

type AdCall = { tool: string; args: Record<string, unknown>; approved: boolean }

/** Each JSON-RPC POST has its own short-lived, method-bound proof. Never forward it on a redirect. */
export function advertisingFetch(input: {
  settings: UoaDelegatedIdentitySettings
  identity: UoaSubjectAssertionIdentity
  provenance: { requestId: string; agentId: string; runId: string; toolCallId: string }
  assertCallAllowed: (name: string) => Promise<void>
  call?: AdCall
  onConflict?: () => void
  send?: typeof safeFetch
}): NonNullable<McpHttpSpec['fetchImpl']> {
  const { identity, settings, call, provenance, send = safeFetch } = input
  let sentCall = false
  return async (target, init) => {
    const url = typeof target === 'string' || target instanceof URL ? String(target) : target.url
    if (url !== ADGOES_MCP) throw new Error('Advertising endpoint changed.')
    // Streamable HTTP may attempt the optional server event stream.
    if (init?.method === 'GET') return new Response(null, { status: 405 })
    if (init?.method !== 'POST' || typeof init.body !== 'string') throw new Error('Unsupported advertising request.')
    const rpc = JSON.parse(init.body) as { method: string;
      params?: { name?: string; arguments?: Record<string, unknown> } }
    const invoke = rpc.method === 'tools/call'
    if (invoke) {
      if (sentCall || !call || rpc.params?.name !== call.tool
        || deepCrmArgumentsSha256(normalizeAdvertisingArguments(rpc.params.arguments ?? {}))
          !== deepCrmArgumentsSha256(call.args)) {
        throw new Error('Advertising call changed or was already sent.')
      }
      sentCall = true
    } else if (!['initialize', 'notifications/initialized', 'tools/list'].includes(rpc.method)) {
      throw new Error('Unsupported advertising method.')
    }
    const now = Math.floor(Date.now() / 1000)
    const subjectToken = await createUoaSubjectAssertion(settings, identity, settings.authBaseUrl + '/auth/token', now)
    const delegation = await exchangeUoaDelegation(settings,
      (exchangeUrl, request) => send(exchangeUrl, { ...request, signal: AbortSignal.timeout(10000) },
        { maxRedirects: 0 }),
      { subjectToken, scope: 'ai.invoke', audience: ADGOES_ORIGIN, tokenVersion: identity.tokenVersion,
        nowSeconds: now, fallbackTtlSeconds: 120 })
    const payload = delegation.token.split('.')[1]
    const delegationJti: unknown = payload && JSON.parse(Buffer.from(payload, 'base64url').toString()).jti
    if (typeof delegationJti !== 'string' || !delegationJti) throw new Error('Advertising delegation is incomplete.')
    const headers = new Headers(init.headers)
    headers.delete('Authorization')
    headers.delete('Cookie')
    headers.set('X-UOA-Delegation', delegation.token)
    headers.set('X-Nessie-Context', signWithUoaConfigKey(settings, {
      iss: 'https://' + settings.sourceDomain, aud: ADGOES_ORIGIN, sub: identity.subject,
      orgId: identity.organizationId, teamId: identity.teamId, method: rpc.method,
      delegation_jti: delegationJti, ...provenance, jti: randomUUID(), iat: now, exp: now + 120,
      ...(invoke && call ? { tool: call.tool, args_sha256: deepCrmArgumentsSha256(call.args),
        ...(typeof call.args.projectId === 'string' ? { projectId: call.args.projectId } : {}),
        ...(call.approved ? { approved: true } : {}) } : {}),
    }))
    if (invoke && call) await input.assertCallAllowed(call.tool)
    const response = await send(url, { ...init, headers }, { maxRedirects: 0 })
    if (invoke && response.status === 409) input.onConflict?.()
    return response
  }
}
