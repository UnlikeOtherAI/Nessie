import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { TestContext } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'

export const digest = (bytes: string) => createHash('sha256').update(bytes).digest('hex')

export async function waitForTriggerEvidenceObserver(dir: string, filename: string, expected?: string,
  waitMs = 120_000) {
  const path = join(dir, filename)
  const deadline = Date.now() + waitMs
  while (!existsSync(path) && Date.now() < deadline) await sleep(250)
  assert.ok(existsSync(path), 'Independent observer did not acknowledge ' + filename)
  if (expected) assert.equal(readFileSync(path, 'utf8').trim(), expected)
}

export const openTriggerEvidenceArchive = (t: TestContext, options = {
  databaseName: 'private_trigger_evidence_test', evidenceVariable: 'NESSIE_TRIGGER_RESOURCE_EVIDENCE',
}) => {
  const databaseUrl = process.env.DATABASE_URL
  assert.ok(databaseUrl, 'Set DATABASE_URL before running the fixture')
  const address = new URL(databaseUrl)
  assert.ok(['postgres:', 'postgresql:'].includes(address.protocol)
    && ['localhost', '127.0.0.1', '[::1]'].includes(address.hostname)
    && !address.searchParams.has('host') && address.pathname === '/' + options.databaseName,
  'Use a newly migrated loopback database named ' + options.databaseName)
  const output = process.env[options.evidenceVariable]
  assert.ok(output, 'Set ' + options.evidenceVariable + ' to a new evidence folder')
  const git = (args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim()
  const sourceRevision = git(['rev-parse', 'HEAD'])
  assert.equal(git(['status', '--porcelain', '--untracked-files=no']), '', 'Commit the candidate before capturing')
  const dir = resolve(output)
  mkdirSync(dir)
  const files: { file: string; sha256: string }[] = []
  const save = (file: string, data: unknown) => {
    const bytes = JSON.stringify(data, (_key, value: unknown) =>
      typeof value === 'bigint' ? value.toString() : value, 2) + '\n'
    writeFileSync(join(dir, file), bytes, { flag: 'wx', mode: 0o600 })
    const receipt = { file, sha256: digest(bytes) }
    files.push(receipt)
    return receipt
  }
  t.after(() => t.diagnostic(JSON.stringify({ dir, index: save('index.json', { sourceRevision, files }) })))
  return { sourceRevision, databaseUrl, save, dir }
}
