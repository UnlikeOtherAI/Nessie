import { createHash, generateKeyPairSync, randomUUID, type KeyObject } from 'node:crypto'

import { deepCrmArgumentsSha256 } from '@nessie/runtime'
import { exportJWK, SignJWT } from 'jose'

import type { SigningKeysFetch } from '../../src/services/product-delegation/proofs.js'
import { parseProductRegistry } from '../../src/services/product-delegation/registry.js'

/**
 * UnlikeOtherAI and DeepTest as Nessie sees them: two key sets, and the three proofs DeepTest sends with a
 * call (`packages/actions/src/trackers/uoa-link.ts` there). Every claim can be replaced, to send a bad one.
 */
export const AUDIENCE = 'https://api.nessie.test'
export const UOA_ISSUER = 'https://uoa.test'
export const DEEPTEST_KEY = 'synthetic-key-nessie-issued-to-deeptest'
const DEEPTEST_DOMAIN = 'api.deeptest.test'
const DEEPTEST_JWKS = `https://${DEEPTEST_DOMAIN}/.well-known/jwks.json`

export const sha256 = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex')

export const TOOLS = ['nessie_team_list', 'nessie_code_review_project_list', 'nessie_board_list',
  'nessie_code_review_findings_import', 'nessie_code_review_finding_get', 'nessie_task_create',
  'nessie_task_search', 'nessie_task_get']

export const registration = (over: Record<string, unknown> = {}) => ({
  keyHashes: [sha256(DEEPTEST_KEY)], contextJwksUrl: DEEPTEST_JWKS, contextIssuer: `https://${DEEPTEST_DOMAIN}`,
  sourceDomain: DEEPTEST_DOMAIN, product: 'deeptest', tools: TOOLS, ...over,
})
export const registry = parseProductRegistry(JSON.stringify({ deeptest: registration() }))

const keyPair = () => generateKeyPairSync('rsa', { modulusLength: 2048 })
export const uoaKey = keyPair()
export const deepTestKey = keyPair()
/** Signs as well as the others and is in nobody's key set. */
export const strangerKey = keyPair()

const keySet = async (key: KeyObject, kid: string) =>
  Response.json({ keys: [{ ...await exportJWK(key), kid, alg: 'RS256', use: 'sig' }] })

/** Serves both key sets. `down` names the ones that do not answer. */
export const keyServer = () => {
  const state = { down: new Set<'deeptest' | 'uoa'>(), reads: [] as string[] }
  const fetchKeys: SigningKeysFetch = async (url) => {
    state.reads.push(url)
    if (url === `${UOA_ISSUER}/oauth/jwks.json` && !state.down.has('uoa')) return keySet(uoaKey.publicKey, 'uoa')
    if (url === DEEPTEST_JWKS && !state.down.has('deeptest')) return keySet(deepTestKey.publicKey, 'deeptest')
    throw new Error('The key set does not answer')
  }
  return { ...state, fetchKeys }
}

export type Person = { subject: string; organizationId: string; teamId: string; tokenVersion: number }
export type Call = { name: string; arguments: Record<string, unknown> }
type Claims = Record<string, unknown>
export type Tampering = {
  delegation?: Claims
  context?: Claims
  delegationKey?: KeyObject
  contextKey?: KeyObject
  /** Moves both proofs in time, in seconds. */
  shift?: number
}

const sign = (claims: Claims, key: KeyObject, kid: string) =>
  // A claim set to `undefined` is one left out.
  new SignJWT(JSON.parse(JSON.stringify(claims))).setProtectedHeader({ alg: 'RS256', kid, typ: 'JWT' }).sign(key)

/** The headers DeepTest sends with one call for one person. */
export const proofsFor = async (person: Person, call: Call, change: Tampering = {}): Promise<Record<string, string>> => {
  const iat = Math.floor(Date.now() / 1000) + (change.shift ?? 0)
  const jti = randomUUID()
  const delegation = await sign({
    iss: UOA_ISSUER, aud: AUDIENCE, sub: person.subject, jti, iat, exp: iat + 300, tv: person.tokenVersion,
    source_domain: DEEPTEST_DOMAIN, product: 'deeptest', azp: DEEPTEST_DOMAIN, scope: 'ai.invoke',
    org: { org_id: person.organizationId, org_role: 'member' },
    active: { orgId: person.organizationId, teamId: person.teamId }, ...change.delegation,
  }, change.delegationKey ?? uoaKey.privateKey, 'uoa')
  const context = await sign({
    iss: `https://${DEEPTEST_DOMAIN}`, aud: AUDIENCE, sub: person.subject, actor: 'human', tool: call.name,
    args_sha256: deepCrmArgumentsSha256(call.arguments), delegation_jti: jti, requestId: randomUUID(),
    iat, exp: iat + 120, jti: randomUUID(), ...change.context,
  }, change.contextKey ?? deepTestKey.privateKey, 'deeptest')
  return { authorization: `Bearer ${DEEPTEST_KEY}`, 'x-uoa-delegation': delegation, 'x-app-context': context }
}

export const rpc = (call: Call) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: call })
