import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Readable } from 'node:stream'
import type { Attachment } from '@prisma/client'
import type { FileService } from '@nessie/runtime'

import {
  createTeamScopeAdmitter, currentAdmittedTeamScope, TeamScopeError,
  withAdmittedTeamScope, withRefreshedTeamScope, withoutAdmittedTeamScope,
  type TeamScopeAdmission,
} from '@nessie/db'
import {
  assertOutsideWorkerTransaction, inWorkerContentTransaction, lazyWorkerClaimOperation,
  runWithFreshWorkerClaim, withWorkerClaim, type FreshClaimAuthority,
} from '../src/authority/claim-context.js'
import { bindToolDispatchToWorkerClaims } from '../src/authority/tool-dispatch.js'
import { bindServiceToWorkerClaims, retainServiceInWorkerClaim } from '../src/authority/claim-services.js'
import { bindFileServiceToWorkerClaims } from '../src/authority/file-service.js'

const harness = async () => {
  const teamId = randomUUID()
  let version = '3'
  let verified = 0
  let allowed = true
  const original: Omit<TeamScopeAdmission, 'expiresAt'> = {
    organizationId: randomUUID(), teamId, principalId: randomUUID(), principalKind: 'user',
    authorityKind: 'job_claim', authorityRef: randomUUID(), authorityFence: 'fixed-receipt-fence',
    subjectVersion: version, externalOrganizationId: 'uoa-org', externalTeamId: 'uoa-team',
  }
  const proof = Object.freeze({ token: randomUUID() })
  const admitter = createTeamScopeAdmitter({ verify: async (input) => {
    assert.equal(input, proof)
    assert.equal(currentAdmittedTeamScope(), undefined, 'The authority runs outside content ALS')
    if (!allowed) throw new TeamScopeError('Revoked original claim')
    verified += 1
    return { ...original, subjectVersion: version, expiresAt: Date.now() + 30_000 }
  } })
  const scope = await admitter.admit(proof)
  const authority: FreshClaimAuthority = {
    runWithFreshClaimAuthority: (body) => withRefreshedTeamScope(scope, () => body()),
  }
  return { authority, scope, teamId, verified: () => verified,
    revoke: () => { allowed = false }, replace: () => { version = '4' } }
}

test('worker standalone operations refresh the original proof, preserving one fixed team', async () => {
  const h = await harness()
  await withAdmittedTeamScope(h.scope, () => withWorkerClaim(h.authority, async () => {
    for (let i = 0; i < 3; i += 1) await runWithFreshWorkerClaim(async () => {
      assert.equal(currentAdmittedTeamScope()?.teamId, h.teamId)
    })
  }))
  assert.equal(h.verified(), 4)
  await assert.rejects(runWithFreshWorkerClaim(async () => undefined), TeamScopeError)
})

test('revoked and replacement proofs refuse the continuation before side effects', async () => {
  for (const action of ['revoke', 'replace'] as const) {
    const h = await harness()
    let effects = 0
    await withWorkerClaim(h.authority, async () => {
      await runWithFreshWorkerClaim(async () => undefined)
      h[action]()
      await assert.rejects(runWithFreshWorkerClaim(async () => { effects += 1 }), TeamScopeError)
    })
    assert.equal(effects, 0)
  }
})

test('lazy queries cannot execute under another claim or after their claim retires', async () => {
  const h = await harness()
  let escaped: Promise<string> | undefined
  await withWorkerClaim(h.authority, async () => {
    escaped = lazyWorkerClaimOperation(async () => 'private')
    assert.equal(h.verified(), 1, 'Creation alone performs no verification or query')
  })
  await assert.rejects(async () => escaped, TeamScopeError)
  await withWorkerClaim(h.authority, async () => {
    await assert.rejects(async () => escaped, TeamScopeError)
  })
})

test('one callback transaction keeps its admission and cannot send provider work', async () => {
  const h = await harness()
  await withWorkerClaim(h.authority, () => runWithFreshWorkerClaim(() => inWorkerContentTransaction(async () => {
    const entered = currentAdmittedTeamScope()
    await runWithFreshWorkerClaim(async () => assert.equal(currentAdmittedTeamScope(), entered))
    assert.throws(assertOutsideWorkerTransaction, TeamScopeError)
    assert.equal(h.verified(), 2, 'Only transaction entry renews the admission')
    await assert.rejects(withoutAdmittedTeamScope(() => runWithFreshWorkerClaim(async () => undefined)), TeamScopeError)
  })))
})

test('service results and stream chunks are rechecked after awaited provider work', async () => {
  const h = await harness()
  let closed = false
  const service = bindServiceToWorkerClaims({
    request: async () => { h.revoke(); return 'private-provider-result' },
    stream: async function* () { yield 'first'; h.revoke(); yield 'forbidden' },
    close: () => { closed = true },
  }, { lifecycleMethods: ['close'], network: true, streamMethods: ['stream'] })
  await withWorkerClaim(h.authority, async () => assert.rejects(service.request(), TeamScopeError))
  service.close()
  assert.equal(closed, true, 'Lifecycle keeps its synchronous contract')
  const second = await harness()
  let streamClosed = false
  const stream = bindServiceToWorkerClaims({
    stream: async function* () {
      try { yield 'first'; second.revoke(); yield 'forbidden' }
      finally { streamClosed = true; assert.equal(currentAdmittedTeamScope(), undefined) }
    },
  }, { streamMethods: ['stream'], network: true })
  await withWorkerClaim(second.authority, async () => {
    const iterator = stream.stream()
    assert.equal((await iterator.next()).value, 'first')
    await assert.rejects(iterator.next(), TeamScopeError)
  })
  assert.equal(streamClosed, true, 'Retirement still cancels its already-open stream without product authority')
})

test('an inherited timer cannot use a retired worker frame', async () => {
  const h = await harness()
  let continueTimer: (() => Promise<void>) | undefined
  await withWorkerClaim(h.authority, async () => {
    continueTimer = () => runWithFreshWorkerClaim(async () => undefined)
  })
  await assert.rejects(continueTimer!(), TeamScopeError)
})


test('a prepared tool cannot dispatch after its original authorizer is revoked', async () => {
  const h = await harness()
  let dispatched = 0
  const result = { inputSummary: 'prepared', output: 'private-result', success: true }
  const tools = bindToolDispatchToWorkerClaims({
    executeTool: async () => { dispatched += 1; return result },
    prepareTool: async () => ({ kind: 'execute', execute: async () => { dispatched += 1; return result } }),
  })
  await withWorkerClaim(h.authority, async () => {
    const prepared = await tools.prepareTool!('mailbox_send', {}, 'original-call')
    assert.equal(prepared.kind, 'execute')
    h.revoke()
    if (prepared.kind === 'execute') await assert.rejects(prepared.execute(), TeamScopeError)
    await assert.rejects(tools.executeTool('mailbox_send', {}, 'later-call'), TeamScopeError)
  })
  assert.equal(dispatched, 0)
})

test('a tool result produced after original authority changes cannot enter the next model turn', async () => {
  const h = await harness()
  const tools = bindToolDispatchToWorkerClaims({
    executeTool: async () => { h.replace(); return { inputSummary: 'read', output: 'private-result', success: true } },
  })
  await withWorkerClaim(h.authority, () => assert.rejects(tools.executeTool('clients_read', {}, 'call'), TeamScopeError))
})

test('an active stream cannot begin under a second job or after its own claim retires', async () => {
  const original = await harness()
  const other = await harness()
  let opened = 0
  let iterator: AsyncIterator<string> | undefined
  let ready: () => void = () => undefined
  const created = new Promise<void>((resolve) => { ready = resolve })
  let release: () => void = () => undefined
  const released = new Promise<void>((resolve) => { release = resolve })
  const service = bindServiceToWorkerClaims({
    stream: async function* () { opened += 1; yield 'original-team-private-content' },
  }, { streamMethods: ['stream'], network: true })
  const active = withWorkerClaim(original.authority, async () => {
    iterator = service.stream()
    ready()
    await released
    const own = service.stream()
    assert.equal((await own.next()).value, 'original-team-private-content')
    await own.return(undefined)
  })
  try {
    await created
    await withWorkerClaim(other.authority, async () => assert.rejects(iterator!.next(), TeamScopeError))
    assert.equal(opened, 0, 'The copied continuation does not open a provider under the second job')
  } finally { release(); await active }
  assert.equal(opened, 1, 'The original live job retains its own working provider')
  let retired: AsyncIterator<string> | undefined
  await withWorkerClaim(original.authority, async () => { retired = service.stream() })
  await assert.rejects(retired!.next(), TeamScopeError)
  assert.equal(opened, 1)
})

test('a prepared tool keeps its originating active job rather than borrowing another valid job', async () => {
  const original = await harness()
  const other = await harness()
  let effects = 0
  const result = { success: true, inputSummary: 'read', output: 'original-team-private-content' }
  const tools = bindToolDispatchToWorkerClaims({
    executeTool: async () => { effects += 1; return result },
    prepareTool: async () => ({ kind: 'execute', execute: async () => { effects += 1; return result } }),
  })
  let execute: (() => Promise<typeof result>) | undefined
  let ready: () => void = () => undefined
  const created = new Promise<void>((resolve) => { ready = resolve })
  let release: () => void = () => undefined
  const released = new Promise<void>((resolve) => { release = resolve })
  const active = withWorkerClaim(original.authority, async () => {
    const prepared = await tools.prepareTool!('clients_read', {}, 'original-call')
    assert.equal(prepared.kind, 'execute')
    if (prepared.kind === 'execute') execute = prepared.execute
    ready()
    await released
    assert.deepEqual(await execute!(), result)
  })
  try {
    await created
    await withWorkerClaim(other.authority, async () => assert.rejects(execute!(), TeamScopeError))
    assert.equal(effects, 0)
  } finally { release(); await active }
  assert.equal(effects, 1, 'Only the original active claim can dispatch the prepared tool')
  await assert.rejects(execute!(), TeamScopeError)
  assert.equal(effects, 1)
})

test('a yielded stream still refuses another active job without consuming its next private chunk', async () => {
  const original = await harness()
  const other = await harness()
  let chunks = 0
  const service = bindServiceToWorkerClaims({ stream: async function* () {
    chunks += 1; yield 'first'
    chunks += 1; yield 'second'
  } }, { streamMethods: ['stream'], network: true })
  let iterator: AsyncIterator<string> | undefined
  let ready: () => void = () => undefined
  const created = new Promise<void>((resolve) => { ready = resolve })
  let release: () => void = () => undefined
  const released = new Promise<void>((resolve) => { release = resolve })
  const active = withWorkerClaim(original.authority, async () => {
    iterator = service.stream()
    assert.equal((await iterator.next()).value, 'first')
    ready()
    await released
    assert.equal((await iterator.next()).value, 'second')
    await iterator.return?.()
  })
  try {
    await created
    await withWorkerClaim(other.authority, async () => assert.rejects(iterator!.next(), TeamScopeError))
    assert.equal(chunks, 1)
  } finally { release(); await active }
  assert.equal(chunks, 2)
})

const fileService = (source: Readable, open?: () => void): FileService => ({
  // This unit fixture exercises storage-object lifetime only; it does not
  // establish attachment-row RLS or configured-source admission.
  openStream: async () => {
    open?.()
    return { stream: source, attachment: { id: randomUUID() } as Attachment }
  },
}) as FileService

test('buffered file bytes recheck original authority before every awaited chunk', async () => {
  const h = await harness()
  const source = Readable.from([Buffer.from('first'), Buffer.from('forbidden')])
  const files = bindFileServiceToWorkerClaims(fileService(source))
  await withWorkerClaim(h.authority, async () => {
    const opened = await files.openStream(randomUUID(), randomUUID())
    assert.ok(opened)
    const iterator = opened.stream[Symbol.asyncIterator]()
    assert.equal(Buffer.from((await iterator.next()).value as Uint8Array).toString(), 'first')
    h.revoke()
    await assert.rejects(iterator.next(), TeamScopeError)
    assert.equal(source.destroyed, true)
    assert.equal(opened.stream.destroyed, true)
  })
})

test('an opened file cannot transfer to another active job or expose storage buffers', async () => {
  const original = await harness()
  const other = await harness()
  const source = Readable.from([Buffer.from('original-team-private-bytes')])
  const files = bindFileServiceToWorkerClaims(fileService(source))
  let opened: Awaited<ReturnType<FileService['openStream']>> = null
  let ready: () => void = () => undefined
  const created = new Promise<void>((resolve) => { ready = resolve })
  let release: () => void = () => undefined
  const released = new Promise<void>((resolve) => { release = resolve })
  const active = withWorkerClaim(original.authority, async () => {
    opened = await files.openStream(randomUUID(), randomUUID())
    ready()
    await released
    const chunk = await opened!.stream[Symbol.asyncIterator]().next()
    assert.equal(Buffer.from(chunk.value as Uint8Array).toString(), 'original-team-private-bytes')
    opened!.stream.destroy()
  })
  try {
    await created
    await withWorkerClaim(other.authority, async () => {
      await assert.rejects(opened!.stream[Symbol.asyncIterator]().next(), TeamScopeError)
      assert.equal(opened!.stream.readableLength, 0)
    })
    assert.equal(source.destroyed, false, 'A rejected recipient does not cancel the original unopened stream')
  } finally { release(); await active }
})

test('source revocation during file open cancels the returned storage object before output', async () => {
  const h = await harness()
  const source = Readable.from([Buffer.from('private')])
  const files = bindFileServiceToWorkerClaims(fileService(source, h.revoke))
  await withWorkerClaim(h.authority, async () =>
    assert.rejects(files.openStream(randomUUID(), randomUUID()), TeamScopeError))
  assert.equal(source.destroyed, true)
})

test('a retained service bundle and a saved nested method keep one original active job', async () => {
  const original = await harness()
  const other = await harness()
  let effects = 0
  let services: { nested: { run: () => number } } | undefined
  let run: (() => number) | undefined
  let ready: () => void = () => undefined
  const created = new Promise<void>((resolve) => { ready = resolve })
  let release: () => void = () => undefined
  const released = new Promise<void>((resolve) => { release = resolve })
  const active = withWorkerClaim(original.authority, async () => {
    services = retainServiceInWorkerClaim({ nested: { run: () => ++effects } })
    run = services.nested.run
    ready()
    await released
    assert.equal(run!(), 1)
  })
  try {
    await created
    await withWorkerClaim(other.authority, async () => {
      assert.throws(() => services!.nested, TeamScopeError)
      assert.throws(() => run!(), TeamScopeError)
    })
    assert.equal(effects, 0)
  } finally { release(); await active }
  assert.throws(() => run!(), TeamScopeError)
  assert.equal(effects, 1)
})
