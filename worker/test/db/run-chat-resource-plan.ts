import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { TestContext } from 'node:test'

// A read on a PA handoff is a conversation read. Its HTTP route is distinct from the voice WebSocket.
const entries = [
  ['text', '01.07', 'worker', 'human-invoker', 'channel'],
  ['mcp-text', '01.07', 'mcp', 'human-invoker', 'channel'],
  ['bound', '01.04', 'worker', 'inherited-run', 'bound-conversation'],
  ['dm', '01.03', 'http', 'private-owner', 'direct-conversation'],
  ['thread', '01.02', 'http', 'human-invoker', 'reply-thread'],
  ['multiple-shared', '01.06', 'worker', 'human-invoker', 'channel'],
  ['multiple-personal', '01.06', 'worker', 'private-owner', 'channel'],
  ['presence', '01.08', 'worker', 'private-owner', 'shared-channel'],
  ['other-presence', '01.08', 'worker', 'private-owner', 'shared-channel'],
  ['pending', '16.05', 'worker', 'inherited-run', 'origin-conversation'],
  ['steer', '16.05', 'worker-steer', 'inherited-run', 'origin-conversation'],
  ['voice', '18.02', 'http-voice-handoff', 'voice-session-owner', 'origin-conversation'],
] as const

const thirdTrancheEntries = entries.filter(([label]) =>
  label === 'multiple-shared' || label === 'steer' || label === 'voice')

export const freezeChatResourcePlan = (t: TestContext, scope: { userId: string; teamId: string; agentId: string },
  presence: { userId: string; agentId: string },
  pages: readonly { id: string; marker: string; versionId: string; spaceId: string; members: string[] }[], exact: boolean) => {
  const build = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  const productRevision = exact ? '306835dc1b3dde6e9c6f98a96f9c1f415e5934d4' : build
  if (exact) {
    execFileSync('git', ['diff', '--quiet', productRevision, '--',
      'worker/src', 'api/src', 'api/prisma', 'packages', 'pnpm-lock.yaml'])
  }
  const output = process.env.NESSIE_CHAT_ENTRY_EVIDENCE
  if (output) {
    assert.equal(execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], { encoding: 'utf8' }).trim(), '')
    mkdirSync(output)
  }
  const files: { file: string; sha256: string }[] = []
  const save = (name: string, value: unknown) => {
    const bytes = JSON.stringify(value, null, 2) + '\n'
    if (output) writeFileSync(join(output, name + '.json'), bytes, { flag: 'wx' })
    const receipt = { file: name + '.json', sha256: createHash('sha256').update(bytes).digest('hex') }
    files.push(receipt)
    t.diagnostic(JSON.stringify(receipt))
  }
  const rows = (exact ? thirdTrancheEntries : entries).flatMap(([label, entry, transport, principalMode, audience]) => {
    const asPresence = label === 'other-presence' || label === 'multiple-personal'
    return (exact ? [pages[0]!, pages[0]!] : pages).map((page, index) => {
      const allow = index === (asPresence ? 1 : 0)
      const attempts = { api: randomUUID(), worker: randomUUID() }
      return { label, entry, transport, principalMode, audience,
      operation: 'read-source-page', stage: 'read', build, team: scope.teamId, target: page.id,
      fixtureRevision: page.versionId, grantRevision: JSON.stringify([page.spaceId, exact && !allow
        ? page.members.filter(member => member !== scope.userId) : page.members]),
      expectedDigest: createHash('sha256').update(page.marker).digest('hex'),
      invokedBy: scope.userId, principal: asPresence ? presence.userId : scope.userId,
      recipient: asPresence || label === 'dm' || label === 'presence' ? presence.agentId : scope.agentId,
      taskScope: `${scope.teamId}/${label}`, arm: allow ? 'allow' : 'deny', expectedApiStatus: allow ? 200 : 403,
      expectedWorkerSignal: allow ? 'page returned' : 'You do not have access to this knowledge page.',
      attempts }
    })
  })
  save('plan', { sourceRevision: build, productRevision, rows })
  t.after(() => save('index', { sourceRevision: build, productRevision, files }))
  return { rows, save }
}
