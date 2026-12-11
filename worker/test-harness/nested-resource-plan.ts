import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

type Case = { entry: string; transport: string; principalMode: string; operation: string;
  stage: string; audience: string }
export const digest = (value: string) => createHash('sha256').update(value).digest('hex')

export function assertNestedEvidenceDatabase() {
  const database = new URL(process.env.DATABASE_URL ?? '')
  assert.ok(['postgres:', 'postgresql:'].includes(database.protocol) && ['127.0.0.1', 'localhost'].includes(database.hostname)
    && database.pathname === '/nested_resource_evidence_test' && !database.searchParams.has('host'))
}

export async function freezeNestedRead(entry: string, operation: string, scope: {
  team: string; taskScope: string; actor: string; requester: string; allowTarget: string; denyTarget: string
  partialTransport?: string; measuredArm?: 'allow' | 'deny'; source?: string
}) {
  assertNestedEvidenceDatabase()
  const output = process.env.NESSIE_NESTED_RESOURCE_EVIDENCE
  assert.ok(output)
  const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim()
  const build = git('rev-parse', 'HEAD')
  assert.match(build, /^[a-f0-9]{40}$/)
  assert.equal(git('status', '--porcelain', '--untracked-files=normal'), '', 'Commit the exact fixture and worker first')
  const inventory = JSON.parse(await readFile(join(git('rev-parse', '--show-toplevel'),
    'docs/testing/agent-permissions/inventory.json'), 'utf8')) as { cases: Case[] }
  const matches = inventory.cases.filter(row => row.entry === entry && row.operation === operation && row.stage === 'read')
  assert.equal(matches.length, 1)
  const row = matches[0]!
  const dir = join(output, entry + '-' + randomUUID())
  await mkdir(dir, { recursive: true })
  const files: { file: string; sha256: string }[] = []
  const save = async (file: string, data: unknown) => {
    const bytes = JSON.stringify(data, null, 2) + '\n'
    await writeFile(join(dir, file), bytes, { flag: 'wx', mode: 0o600 })
    const hash = { file, sha256: digest(bytes) }
    files.push(hash)
    return hash
  }
  const arm = (target: string) => ({ attempts: { api: randomUUID(), agent: randomUUID() },
    targets: { api: target, agent: target }, principal: scope.actor })
  const plan = { ...row, ...scope, ...(scope.partialTransport && { transport: scope.partialTransport }), build,
    fixtureRevision: build, allow: arm(scope.allowTarget), deny: arm(scope.denyTarget) }
  await save('plan.json', plan)
  return { plan, save, finish: () => save('index.json', { sourceRevision: build, files: [...files] }) }
}
