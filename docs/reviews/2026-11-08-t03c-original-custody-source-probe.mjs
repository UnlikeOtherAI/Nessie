import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

// SOURCE/TINY only. No package imports, authority factories, service fakes or retained data.
const root = fileURLToPath(new URL('../../', import.meta.url))
const privateRevision = 'fbf4fb781c32a4f9f354b72df2281c6cb9383524'
const publicRevision = '5688c25c2d9cfa90cc9cf0d84de0403e95cbf0ed'
const read = (path, publicSource = false) => execFileSync('git', [
  '--no-replace-objects', '-C', publicSource ? resolve(root, 'executor') : root,
  'show', `${publicSource ? publicRevision : privateRevision}:${path}`,
], { encoding: 'utf8', maxBuffer: 2 * 1024 * 1024 })
const between = (source, start, end) => {
  const from = source.indexOf(start)
  assert.notEqual(from, -1, `Missing start: ${start}`)
  const to = source.indexOf(end, from + start.length)
  assert.notEqual(to, -1, `Missing end: ${end}`)
  return source.slice(from + start.length, to).trim()
}
let checks = 0
const check = (name, run) => { run(); checks++; process.stdout.write(`ok ${checks} - ${name}\n`) }
const ownerGuard = read('packages/executor-manage/src/executor-coding-session-owner.ts')
const bridge = read('src/coding-session/bridge.ts', true)
const managed = read('src/coding-session/managed-bridge.ts', true)
const admission = read('packages/executor-manage/src/executor-private-session-admission.ts')
const results = read('packages/executor-manage/src/executor-command-results.ts')

check('private bridge guard pins the binding generation but has no session-admission lookup', () => {
  const body = ownerGuard.slice(ownerGuard.indexOf('export const assertExecutorMcpCallPayload'))
  assert.ok(body.includes('original.generationId !== binding.originalOwnerGeneration'))
  assert.ok(body.includes('executorCodingSessionSource.findFirst'))
  assert.equal(body.includes('executorPrivateSessionAdmission'), false)
  assert.equal(body.includes('args.tool'), false)
  assert.equal(body.includes('args.arguments'), false)
})

check('actual managed-list filter retains unadmitted history with the same owner key', () => {
  const expression = between(managed, 'const metas = ', '\n    const sessions = []')
  assert.equal(expression, '(await listSessionMetas(stateDir)).filter((meta) => meta.ownerKey === ownerKey)')
  // Execute only the unchanged pure filter, never listSessionMetas or an owner-authority stub.
  const filter = expression.slice(expression.indexOf('.filter'))
  const select = new Function('metas', 'ownerKey', `return metas${filter}`)
  const metas = [
    { sessionId: 'admitted-managed', ownerKey: 'owner', admitted: true },
    { sessionId: 'legacy-managed', ownerKey: 'owner', admitted: false },
    { sessionId: 'other-owner', ownerKey: 'other', admitted: false },
  ]
  assert.deepEqual(select(metas, 'owner').map(row => row.sessionId), ['admitted-managed', 'legacy-managed'])
})

check('actual bridge list return preserves native and legacy managed entries', () => {
  const list = between(bridge, "if (tool === 'session_list') {", "\n    if (tool === 'session_queue'")
  assert.ok(list.includes('existing.page(args.provider, cursor, search)'))
  const returned = between(list, 'return ', '\n    }')
  assert.equal(returned,
    '{ ...result, ...page, sessions: [...sessions, ...(cursor ? [] : result.sessions as unknown[])] }')
  // The sole transformation removes one TypeScript type assertion from the actual return expression.
  const combine = new Function('result', 'page', 'sessions', 'cursor', `return (${returned.replace(' as unknown[]', '')})`)
  const result = { sessions: [{ sessionId: 'legacy-managed' }] }
  const sessions = [{ sessionId: 'unadmitted-native', origin: 'external' }]
  assert.deepEqual(combine(result, {}, sessions, undefined).sessions.map(row => row.sessionId),
    ['unadmitted-native', 'legacy-managed'])
})

check('external status and native writes have no per-session admission metadata port', () => {
  assert.ok(bridge.includes("return project(await existing.read(args.sessionId, args.detail === 'events'))"))
  assert.ok(bridge.includes("return project(await existing.send(tool.slice(8), sessionIdArgument(args.sessionId),"))
  const dispatch = read('src/mcp-dispatch.ts', true)
  assert.ok(dispatch.includes('sessions.callTool(parsed.data.server, parsed.data.tool, parsed.data.arguments, callMeta'))
  assert.equal(dispatch.includes('originalOwnerGeneration'), false)
  const meta = between(read('src/coding-sessions-daemon.ts', true), 'callMeta: (server, call) => {', '\n    closeAll,')
  assert.ok(meta.includes('[CODING_SESSION_OWNER_META]: ownerKey'))
  assert.equal(meta.includes('sessionId'), false)
  assert.equal(meta.includes('generation'), false)
})

check('the receipt writer stores raw results before the start-only admission hook', () => {
  const write = results.indexOf('resultCiphertext: encryptExecutorCommandJson(encryptionSecret, result)')
  const hook = results.indexOf('await admitExecutorSessionStart', write)
  assert.ok(write > 0 && hook > write)
  assert.equal(results.includes('readExecutorSessionMetadata'), false)
  assert.ok(admission.includes("args.tool !== 'session_start'"))
})

check('actual negative observation fence rejects null/older observations only', () => {
  const expression = between(admission, 'if (existing && (', ')) return')
  assert.equal(expression, '!existing.firstObservedAt || existing.firstObservedAt < command.createdAt')
  const rejects = new Function('existing', 'command', `return (${expression})`)
  const command = { createdAt: new Date(1000) }
  assert.equal(rejects({ firstObservedAt: null }, command), true)
  assert.equal(rejects({ firstObservedAt: new Date(999) }, command), true)
  assert.equal(rejects({ firstObservedAt: new Date(1000) }, command), false)
  assert.equal(rejects({ firstObservedAt: new Date(1001) }, command), false)
  assert.ok(admission.includes('consumeExecutorPrivateSessionOwner(tx, prepared.actor'))
  assert.ok(admission.includes("state: 'result_acknowledged'"))
  assert.ok(admission.includes('originalOwnerGeneration: original.generationId'))
  const observation = read('packages/executor-manage/src/executor-session-views.ts')
  assert.ok(observation.includes('SELECT CURRENT_TIMESTAMP::timestamp(3) AS at'))
  assert.equal((observation.match(/firstObservedAt:/gu) ?? []).length, 1)
  assert.equal(observation.includes('admitExecutorSessionStart'), false)
})

check('actual replay comparison rejects changes to every captured association field', () => {
  const expression = between(admission, 'const matches = (row: typeof previous) => ', '\n  if (previous)')
  const matches = new Function('row', 'accepted', `return (${expression})`)
  const accepted = { executorId: 'e', sessionId: 's', commandId: 'c', generationId: 'g', ownerKey: 'o', evidenceDigest: 'd' }
  assert.equal(matches({ ...accepted }, accepted), true)
  for (const field of Object.keys(accepted)) assert.equal(matches({ ...accepted, [field]: 'different' }, accepted), false)
  assert.ok(admission.includes("throw new Error('EXECUTOR_SESSION_ADMISSION_CONFLICT')"))
})

check('read/control purpose checks and canonical metadata caller remain explicit', () => {
  const owner = read('packages/executor-manage/src/executor-private-session-owner.ts')
  assert.ok(owner.includes('purpose === this.#scope.purpose'))
  assert.ok(owner.includes('prepared instanceof OriginalOwnerReceipt'))
  const control = owner.indexOf("if (purpose === 'control')")
  assert.ok(control > owner.indexOf('consumeActorHumanAuthority(db, actor)'))
  assert.ok(owner.indexOf('!await originalExecutorOwnerEvidence(db, owner)', control) > control)
  const metadata = read('packages/executor-manage/src/executor-session-metadata.ts')
  assert.ok(metadata.includes('await sessionAccessWhere(prisma, actor)'))
  const actions = read('packages/executor-manage/src/executor-session-actions.ts')
  assert.ok(actions.includes('if (!canInteract || !teamId) throw sessionNotFound()'))
  assert.ok(actions.includes('if (!canInteract || row.executor.pairingOwnerUserId !== current.userId) continue'))
})

check('committed prepared-target check is current-subject equality with no mismatch invalidation', () => {
  const changes = read('packages/executor-manage/src/executor-access-changes.ts')
  const mismatch = between(changes, 'if (targetId && (', '\n    if (\n      stored.requiresFreshVerification')
  assert.ok(mismatch.includes('!== stored.targetUoaSubject'))
  assert.ok(mismatch.includes('throw new ExecutorError(EXECUTOR_ERROR_CODES.ACCESS_CHANGE_STALE'))
  assert.equal(mismatch.includes('update'), false)
  const oldMigration = read('api/prisma/migrations/20261108003000_executor_private_assignment_subject_authority/migration.sql')
  assert.ok(oldMigration.includes('UPDATE executor_private_assignments SET invalidated_at'))
  assert.equal(oldMigration.includes('executor_continuations'), false)
})

const peakKiB = process.resourceUsage().maxRSS
assert.ok(peakKiB <= 256 * 1024, `Probe exceeded 256 MiB: ${peakKiB} KiB`)
process.stdout.write(JSON.stringify({ checks, privateRevision, publicRevision, peakRssKiB: peakKiB,
  heapLimitMiB: 128, packageImports: 0, authorityOrServiceInvocations: 0 }) + '\n')
