import assert from 'node:assert/strict'
import test from 'node:test'
import { SourceAuthError, SourceCredentialRejectedError, SourceRateLimitedError } from '@nessie/board-sources'
import { createGitHubAdapter } from '../src/adapter.js'
import type { GitHubTransport } from '../src/http.js'

const adapter = (json: GitHubTransport['json']) => createGitHubAdapter({ transport: { json } })

test('personal tokens work without a deployment OAuth app and preserve provider account identity', async () => {
  const github = adapter(async <T>(input: Parameters<GitHubTransport['json']>[0]) => {
    assert.equal(input.url, 'https://api.github.com/user')
    assert.equal(input.headers?.authorization, 'Bearer fixture-token')
    assert.deepEqual(input.allowedHosts, ['api.github.com', 'github.com'])
    return { id: 42 } as T
  })
  assert.equal(github.auth.oauth, undefined)
  const result = await github.auth.apiKey!.verify({ token: ' fixture-token ' })
  assert.equal(result.externalAccountId, '42')
  assert.deepEqual(result.credential, { accessToken: 'fixture-token', scopes: [] })
  assert.deepEqual(result.grantedScopes, [])
})

test('blank and rejected tokens never produce a connection', async () => {
  let calls = 0
  const github = adapter(async () => { calls += 1; throw new SourceAuthError() })
  await assert.rejects(github.auth.apiKey!.verify({ token: '  ' }), SourceCredentialRejectedError)
  assert.equal(calls, 0)
  await assert.rejects(github.auth.apiKey!.verify({ token: 'invalid' }), SourceCredentialRejectedError)
  assert.equal(calls, 1)
})

test('provider outages and throttling retain their retry classification', async () => {
  const error = new SourceRateLimitedError(60)
  const github = adapter(async () => { throw error })
  await assert.rejects(github.auth.apiKey!.verify({ token: 'fixture' }), (cause) => cause === error)
})

test('an invalid provider account response is refused', async () => {
  const github = adapter(async <T>() => ({ id: null }) as T)
  await assert.rejects(github.auth.apiKey!.verify({ token: 'fixture' }), SourceCredentialRejectedError)
})

test('OAuth remains optional alongside token entry, and partial setup never offers it', () => {
  assert.equal(createGitHubAdapter({ clientId: 'only-id' }).auth.oauth, undefined)
  const github = createGitHubAdapter({ clientId: 'client', clientSecret: 'secret' })
  assert.ok(github.auth.apiKey)
  const url = new URL(github.auth.oauth!.buildAuthorizeUrl({ state: 'state', redirectUri: 'https://nessie.example/cb' }))
  assert.equal(url.searchParams.get('client_id'), 'client')
})
