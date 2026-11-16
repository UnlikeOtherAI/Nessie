import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'

import { createUoaOrgMeRequestScope, readUoaOrgMe, retireUoaOrgMeRequestScope,
  shareUoaOrgMeRequestScope, UoaOrgMeRequestScopeError } from '../src/uoa-org-me.js'
import { UoaOrgRequestRejectedError } from '../src/uoa-org-request.js'

const pair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
const privateKeyPem = pair.privateKey.export({ format: 'pem', type: 'pkcs1' }).toString()

const settings = {
  authBaseUrl: 'https://uoa.example.test',
  clientSecret: 'secret',
  configUrl: 'https://nessie.example.test/config',
  kid: 'kid-1',
  privateKeyPem,
  sourceDomain: 'nessie.example.test',
}

const identity = {
  organizationId: 'uoa-org',
  subject: 'subject-1',
  teamId: 'uoa-team-a',
  tokenVersion: 4,
}

const answer = { org: { org_id: 'uoa-org', org_role: 'member', teams: ['uoa-team-a'] } }

const gate = (): { open: () => void; opened: Promise<void> } => {
  let open!: () => void
  const opened = new Promise<void>((resolve) => {
    open = resolve
  })
  return { open, opened }
}

const deps = (fetchImpl: (url: URL, init?: RequestInit) => Promise<Response>) => ({
  fetchImpl: fetchImpl as never,
  resolveHost: async () => ['8.8.8.8'] as never,
})

test('concurrent reads for one session share the single read in flight', async () => {
  const release = gate()
  let calls = 0
  const transport = deps(async (url, init) => {
    calls += 1
    assert.equal(url.pathname, '/org/me')
    assert.deepEqual([...url.searchParams], [
      ['domain', settings.sourceDomain], ['config_url', settings.configUrl],
    ])
    assert.ok(new Headers(init?.headers).get('x-uoa-subject-assertion'))
    await release.opened
    return new Response(JSON.stringify(answer), { status: 200 })
  })

  const reads = Array.from({ length: 25 }, () => readUoaOrgMe(settings, identity, transport))
  release.open()

  for (const read of await Promise.all(reads)) assert.deepEqual(read, answer)
  assert.equal(calls, 1)
})

test('nothing outlives the read: one that starts after it settles asks UOA again', async () => {
  let calls = 0
  const transport = deps(async () => {
    calls += 1
    return new Response(JSON.stringify(answer), { status: 200 })
  })

  await readUoaOrgMe(settings, identity, transport)
  await readUoaOrgMe(settings, identity, transport)
  assert.equal(calls, 2)
})

test('a different subject, team or credential epoch never shares a read', async () => {
  const release = gate()
  const asked: string[] = []
  const transport = deps(async (_url, init) => {
    asked.push(String(new Headers(init?.headers).get('x-uoa-subject-assertion')))
    await release.opened
    return new Response(JSON.stringify(answer), { status: 200 })
  })

  const reads = [
    identity,
    { ...identity, subject: 'subject-2' },
    { ...identity, teamId: 'uoa-team-b' },
    { ...identity, tokenVersion: 5 },
  ].map((each) => readUoaOrgMe(settings, each, transport))
  release.open()
  await Promise.all(reads)

  assert.equal(asked.length, 4)
})

test('a refusal reaches every read that joined it and is not remembered', async () => {
  const release = gate()
  let status = 403
  let calls = 0
  const transport = deps(async () => {
    calls += 1
    await release.opened
    return new Response(JSON.stringify(status === 200 ? answer : { code: 'ACCESS_DENIED' }), { status })
  })

  const reads = Array.from({ length: 3 }, () => readUoaOrgMe(settings, identity, transport))
  release.open()
  for (const read of reads) await assert.rejects(read, UoaOrgRequestRejectedError)
  assert.equal(calls, 1)

  status = 200
  assert.deepEqual(await readUoaOrgMe(settings, identity, transport), answer)
  assert.equal(calls, 2)
})

test('one request scope reuses settled authority and the next request observes revocation', async () => {
  let calls = 0
  let status = 200
  const transport = deps(async () => {
    calls += 1
    return new Response(JSON.stringify(answer), { status })
  })
  const scope = createUoaOrgMeRequestScope()
  await readUoaOrgMe(settings, identity, transport, scope)
  await readUoaOrgMe(settings, identity, transport, scope)
  assert.equal(calls, 1)
  retireUoaOrgMeRequestScope(scope)
  assert.throws(() => readUoaOrgMe(settings, identity, transport, scope), UoaOrgMeRequestScopeError)
  assert.equal(calls, 1, 'an escaped callback cannot turn a retired proof into a new read')
  status = 403
  const next = createUoaOrgMeRequestScope()
  await assert.rejects(readUoaOrgMe(settings, identity, transport, next), UoaOrgRequestRejectedError)
  retireUoaOrgMeRequestScope(next)
  assert.equal(calls, 2)
})

test('a request proof refuses changed subject, organisation, team, epoch and transport', async () => {
  const transport = deps(async () => new Response(JSON.stringify(answer)))
  const scope = createUoaOrgMeRequestScope()
  await readUoaOrgMe(settings, identity, transport, scope)
  for (const changed of [
    { ...identity, subject: 'other' }, { ...identity, organizationId: 'other' },
    { ...identity, teamId: 'other' }, { ...identity, tokenVersion: 5 },
  ]) assert.throws(() => readUoaOrgMe(settings, changed, transport, scope), UoaOrgMeRequestScopeError)
  assert.throws(() => readUoaOrgMe(settings, identity, {}, scope), UoaOrgMeRequestScopeError)
  retireUoaOrgMeRequestScope(scope)
})

test('a refused scoped read never becomes allowed and is not carried into a new scope', async () => {
  let status = 403
  let calls = 0
  const transport = deps(async () => {
    calls += 1
    return new Response(JSON.stringify(answer), { status })
  })
  const scope = createUoaOrgMeRequestScope()
  await assert.rejects(readUoaOrgMe(settings, identity, transport, scope), UoaOrgRequestRejectedError)
  status = 200
  await assert.rejects(readUoaOrgMe(settings, identity, transport, scope), UoaOrgRequestRejectedError)
  assert.equal(calls, 1)
  retireUoaOrgMeRequestScope(scope)
  const recovered = createUoaOrgMeRequestScope()
  assert.deepEqual(await readUoaOrgMe(settings, identity, transport, recovered), answer)
  assert.equal(calls, 2)
  retireUoaOrgMeRequestScope(recovered)
})


test('separate app custody resolvers never share an in-flight authoritative read', async () => {
  const release = gate()
  const proofs: string[] = []
  const transport = deps(async (_url, init) => {
    const assertion = new Headers(init?.headers).get('x-uoa-subject-assertion')!
    const payload = JSON.parse(Buffer.from(assertion.split('.')[1]!, 'base64url').toString())
    proofs.push(payload.assurance_ref)
    await release.opened
    return new Response(JSON.stringify(answer), { status: 200 })
  })
  const captured = { ...identity, assuranceCredentialId: crypto.randomUUID() }
  const first = readUoaOrgMe({ ...settings, assuranceResolver: async () => 'app-one-proof' }, captured, transport)
  const second = readUoaOrgMe({ ...settings, assuranceResolver: async () => 'app-two-proof' }, captured, transport)
  release.open()
  await Promise.all([first, second])
  assert.deepEqual(proofs.sort(), ['app-one-proof', 'app-two-proof'])
})


test('a transferred admission answer cannot outlive its absolute deadline or leak caller mutation', async () => {
  let calls = 0
  const transport = deps(async () => { calls += 1; return Response.json(answer) })
  const source = createUoaOrgMeRequestScope()
  const target = createUoaOrgMeRequestScope()
  const expired = createUoaOrgMeRequestScope()
  try {
    const response = await readUoaOrgMe(settings, identity, transport, source) as typeof answer
    response.org.teams.length = 0
    shareUoaOrgMeRequestScope(source, target, Date.now() + 60_000)
    assert.deepEqual(await readUoaOrgMe(settings, identity, transport, target), answer)
    assert.equal(calls, 1)
    shareUoaOrgMeRequestScope(source, expired, Date.now() - 1)
    shareUoaOrgMeRequestScope(expired, expired, Date.now() + 60_000)
    assert.deepEqual(await readUoaOrgMe(settings, identity, transport, expired), answer)
    assert.equal(calls, 2, 'a delayed handler asks again after the admission deadline')
  } finally {
    for (const scope of [source, target, expired]) retireUoaOrgMeRequestScope(scope)
  }
})
