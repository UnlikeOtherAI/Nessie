// The fixture's sign-in says what the API says: each answer is parsed with the schema it claims to be,
// and has nothing the schema would drop or fill in. The person comes from the fixture each journey runs.
//
//   node --import tsx mobile/test/tablet-native/sign-in.check.mjs
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  AccountSlotSchema, SignedInAccountsResponseSchema,
} from '../../../packages/schemas/src/signed-in-accounts.js'
import { AuthProviderResponseTypeSchema, MeResponseSchema } from '../../../packages/schemas/src/identity.js'
import { createTabletNavigationFixtures } from '../../../admin/e2e/navigation/tablet-sidebar-fixtures.mjs'
import { createNativeClientsFixture } from '../clients-native/fixture.mjs'
import { createNativeSignIn, FIRST_RUN_TOKEN, FIXTURE_BEARER, SIGN_IN_CODE } from './sign-in.mjs'

const origin = 'http://127.0.0.1:6517'
const same = (schema, value, what) => {
  const parsed = schema.safeParse(value)
  assert.ok(parsed.success, what + ': ' + (parsed.success ? '' : parsed.error.issues
    .map(issue => issue.path.join('.') + ' ' + issue.message).join(', ')))
  assert.deepEqual(parsed.data, value, what)
}
const reader = fixture => async () => {
  let me
  const request = { url: () => origin + '/api/auth/me', method: () => 'GET', postData: () => null,
    postDataJSON: () => null, headers: () => ({ authorization: FIXTURE_BEARER }) }
  await fixture.respond({ request: () => request, fulfill: ({ json, body }) => {
    me = (json ?? JSON.parse(body)).data
  } }, request)
  return me
}

for (const [name, fixture] of Object.entries({
  clients: createNativeClientsFixture(), tablet: createTabletNavigationFixtures(),
})) {
  const readMe = reader(fixture)
  const start = options => {
    const signIn = createNativeSignIn({ readMe, ...options })
    return (method, path, body = {}, headers = {}) => signIn.respond({ method, url: new URL(path, origin), body,
      headers: { origin, 'x-nessie-session-client': 'native-ios', ...headers } })
  }
  const session = (reply, status, what) => {
    assert.equal(reply.status, status, what)
    const { token, me, ...rest } = reply.json.data
    assert.deepEqual(rest, {}, what)
    assert.equal(typeof token, 'string', what)
    same(MeResponseSchema, me, name + ' ' + what)
    return reply.headers['set-cookie'].split(';')[0]
  }

  const call = start({})
  const [provider] = (await call('GET', '/api/auth/providers')).json.data
  assert.ok(AuthProviderResponseTypeSchema.safeParse(provider.type).success)
  const code = session(await call('POST', '/api/auth/debug-login/redeem', { token: SIGN_IN_CODE }), 200, 'a login code')
  const first = session(await call('POST', '/api/auth/refresh', {}, { cookie: code }), 200, 'a renewal')

  const verifier = 'v'.repeat(64)
  const redirectUri = 'nessie://auth/callback'
  const asked = new URLSearchParams({ state: 'state', redirectUri,
    codeChallenge: createHash('sha256').update(verifier).digest('base64url') })
  const page = (await call('GET', '/api/auth/providers/' + provider.providerId + '/authorize?' + asked)).json.data
  const back = new URL((await call('GET', page.authorizeUrl)).headers.location)
  assert.equal(back.searchParams.get('state'), 'state')
  const slot = AccountSlotSchema.parse('0123456789abcdef')
  const second = session(await call('POST', '/api/auth/session', { providerId: provider.providerId, redirectUri,
    code: back.searchParams.get('code'), codeVerifier: verifier }, { 'x-nessie-account-slot': slot }), 200, 'a provider')

  const { accounts } = (await call('GET', '/api/auth/accounts', {}, { cookie: first + '; ' + second })).json.data
  same(SignedInAccountsResponseSchema, { accounts }, name + ' accounts')
  assert.deepEqual(accounts.map(account => account.slot), [null, slot])

  session(await start({ firstRun: true })('POST', '/api/auth/bootstrap', { bootstrapToken: FIRST_RUN_TOKEN,
    displayName: 'Alex Example', email: 'alex@example.com', password: 'made-up-password' }), 201, 'a first account')
}
console.log('The fixture sign-in matches the schemas')
