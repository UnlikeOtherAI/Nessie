import assert from 'node:assert/strict'
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, randomUUID, sign, verify } from 'node:crypto'
import undici from 'undici'
import { completeSessionClaims, testPrivateKeyPem, uoaEnv } from '../uoa-auth.fixture.js'

// Process-local upstream only. Every product request still passes normal admission and custody.
export function weeklyTestIssuer(t) {
  const secret = () => randomBytes(32).toString('hex')
  const settings = { ...uoaEnv, UOA_CLIENT_SECRET: secret(), UOA_BILLING_APP_KEY_NESSIE: 'uoa_app_' + secret(),
    NESSIE_AUTH_SECRET: secret(), NESSIE_API_PUBLIC_URL: 'https://api.example.com',
    UOA_BILLING_ACTOR_PRIVATE_JWK_NESSIE: JSON.stringify({
      ...createPrivateKey(testPrivateKeyPem).export({ format: 'jwk' }), kid: 'test-kid' }),
    NESSIE_RATE_LIMIT_LOGIN_IP_MAX: '500', NESSIE_RATE_LIMIT_LOGIN_ACCOUNT_MAX: '500' }
  const previous = new Map(Object.keys(settings).map(key => [key, process.env[key]]))
  Object.assign(process.env, settings)
  t.after(() => { for (const [key, value] of previous) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  } })
  const orgId = randomUUID(), teamId = randomUUID()
  const active = { orgId, teamId }
  const org = { org_id: orgId, org_role: 'member', teams: [teamId], team_roles: { [teamId]: 'member' },
    team_directory: [{ orgId, teamId, name: 'Studio', orgName: 'Test organization' }] }
  const client = createHash('sha256').update(settings.UOA_DOMAIN + settings.UOA_CLIENT_SECRET).digest('hex')
  const key = createPublicKey(testPrivateKeyPem)
  const issuerKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
  const signIns = new Map()
  const codes = new Map(), references = new Map(), families = new Map(), access = new Map()
  const observations = []
  function record(path, subject, signIn) { observations.push({ path, subject, orgId, teamId, signIn }) }
  const transport = async (input, init) => {
    const url = new URL(String(input)), headers = new Headers(init?.headers)
    assert.equal(url.origin, settings.UOA_BASE_URL)
    if (url.pathname === '/auth/token') {
      const { code, code_verifier: verifier } = JSON.parse(init.body)
      const entry = codes.get(code)
      assert.ok(entry && verifier === entry.verifier && headers.get('authorization') === 'Bearer ' + client)
      codes.delete(code)
      const { subject } = entry
      const assuranceId = randomUUID(), reference = secret(), refresh = secret()
      const signIn = (signIns.get(subject) ?? 0) + 1
      signIns.set(subject, signIn)
      const identity = { subject, assuranceId, signIn, expires: new Date(Date.now() + 1_800_000).toISOString() }
      references.set(reference, identity)
      families.set(refresh, subject)
      const encode = v => Buffer.from(JSON.stringify(v)).toString('base64url')
      const payload = encode({ alg: 'RS256' }) + '.' + encode({ ...completeSessionClaims, sub: subject, active,
        org, client_id: client, email: subject + '@example.test', assurance_id: assuranceId, assurance_version: 1 })
      const token = payload + '.' + sign('RSA-SHA256', Buffer.from(payload), issuerKey).toString('base64url')
      access.set(token, subject)
      record(url.pathname, subject)
      return Response.json({ access_token: token, refresh_token: refresh, assurance_ref: reference,
        assurance_expires_at: identity.expires, token_type: 'Bearer', expires_in: 1800, refresh_token_expires_in: 1800 })
    }
    if (url.pathname === '/auth/revoke') {
      const { refresh_token: refresh, scope } = JSON.parse(init.body)
      assert.ok(scope === 'family' && families.has(refresh))
      record(url.pathname, families.get(refresh))
      families.delete(refresh)
      return new Response(null, { status: 204 })
    }
    if (url.pathname === '/billing/v1/service-access/confirm') {
      const body = JSON.parse(init.body)
      assert.ok(body.organisation_id === orgId && body.team_id === teamId &&
        Array.from(references.values()).some(identity => identity.subject === body.user_id))
      record(url.pathname, body.user_id)
      return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } })
    }
    if (url.pathname === '/settings/me/global') return Response.json({ settings: {} })
    let subject
    const assertion = headers.get('x-uoa-subject-assertion')
    if (assertion) {
      const [head, body, signature] = assertion.split('.')
      assert.ok(verify('RSA-SHA256', Buffer.from(head + '.' + body), key, Buffer.from(signature, 'base64url')))
      const claims = JSON.parse(Buffer.from(body, 'base64url'))
      const proof = references.get(claims.assurance_ref)
      assert.ok(proof && proof.subject === claims.sub && claims.tv === completeSessionClaims.tv)
      assert.deepEqual(claims.active, active)
      subject = proof.subject
      record(url.pathname, subject, proof.signIn)
      if (url.pathname === '/org/assurance/validate') {
        const args = JSON.parse(init.body)
        assert.ok(args.assurance_ref === claims.assurance_ref && args.org_id === orgId && args.team_id === teamId)
        return Response.json({ ok: true, active: true, method: 'sso', policy_generation: 1,
          assurance_id: proof.assuranceId, expires_at: proof.expires, recheck_by: new Date(Date.now() + 60_000).toISOString() })
      }
    } else subject = access.get(headers.get('x-uoa-access-token')?.slice(7))
    assert.ok(subject && url.pathname === '/org/me', 'unexpected upstream endpoint ' + url.pathname)
    return Response.json({ ok: true, org, self_identity: { subject, email: subject + '@example.test', display_name: 'Weekly member', avatar_image_url: null } })
  }
  // Override only the existing pinned-fetch transport. The loopback socket guard stays installed.
  const previousFetch = undici.fetch
  undici.fetch = transport
  t.after(() => { undici.fetch = previousFetch })
  return { orgId, teamId, observations, loginInput(subject) {
    const code = secret(), codeVerifier = secret()
    codes.set(code, { subject, verifier: codeVerifier })
    return { providerId: 'uoa', code, codeVerifier, redirectUri: settings.UOA_REDIRECT_URL }
  } }
}
