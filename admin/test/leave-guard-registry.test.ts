import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  createLeaveGuardRegistry,
  resolveBlockingOwnerId,
} from '../src/providers/leave-guard-registry'

const srcRoot = fileURLToPath(new URL('../src/', import.meta.url))

const walkSources = (dir: string, out: string[] = []): string[] => {
  for (const entry of readdirSync(dir)) {
    const full = `${dir}${entry}`
    if (statSync(full).isDirectory()) walkSources(`${full}/`, out)
    else if (/\.tsx?$/.test(entry)) out.push(full)
  }
  return out
}

test('leave guard registry tracks active guards and resolves sequential owners', () => {
  const registry = createLeaveGuardRegistry()
  let notifications = 0
  const unsubscribe = registry.subscribe(() => {
    notifications += 1
  })

  registry.setGuard('g1', false)
  registry.setGuard('g2', false)
  assert.equal(registry.hasActiveGuard(), false)
  assert.equal(resolveBlockingOwnerId(registry.getSnapshot(), 'nav-1'), null)

  // Activate both guards simultaneously.
  registry.setGuard('g1', true)
  registry.setGuard('g2', true)
  assert.equal(registry.hasActiveGuard(), true)
  assert.equal(resolveBlockingOwnerId(registry.getSnapshot(), null), null)
  assert.equal(resolveBlockingOwnerId(registry.getSnapshot(), 'nav-1'), 'g1')

  // Approving the first guard hands off ownership to the second guard.
  const hasMoreAfterG1 = registry.approve('g1', 'nav-1')
  assert.equal(hasMoreAfterG1, true)
  assert.equal(resolveBlockingOwnerId(registry.getSnapshot(), 'nav-1'), 'g2')

  // A different navigation key ignores earlier approvals.
  assert.equal(resolveBlockingOwnerId(registry.getSnapshot(), 'nav-2'), 'g1')

  // Approving the second guard clears all remaining blockers for nav-1.
  const hasMoreAfterG2 = registry.approve('g2', 'nav-1')
  assert.equal(hasMoreAfterG2, false)
  assert.equal(resolveBlockingOwnerId(registry.getSnapshot(), 'nav-1'), null)

  // Clearing approvals restores g1 as owner for the next block.
  registry.clearApprovals()
  assert.equal(resolveBlockingOwnerId(registry.getSnapshot(), 'nav-1'), 'g1')

  // Deactivating g1 hands off to g2; removing g2 clears all active guards.
  registry.setGuard('g1', false)
  assert.equal(resolveBlockingOwnerId(registry.getSnapshot(), 'nav-1'), 'g2')
  registry.removeGuard('g2')
  assert.equal(registry.hasActiveGuard(), false)
  assert.equal(resolveBlockingOwnerId(registry.getSnapshot(), 'nav-1'), null)

  unsubscribe()
  assert.ok(notifications > 0)
})

test('only LeaveGuardProvider calls React Router useBlocker and RootLayout mounts it', () => {
  const callers: string[] = []
  for (const file of walkSources(srcRoot)) {
    const rel = file.slice(srcRoot.length)
    const content = readFileSync(file, 'utf8')
    const stripped = content
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/[^\n]*/g, '')
    if (/\buseBlocker\b/.test(stripped)) {
      callers.push(rel)
    }
  }
  assert.deepEqual(callers, ['providers/LeaveGuardProvider.tsx'])

  const rootLayout = readFileSync(`${srcRoot}layouts/RootLayout.tsx`, 'utf8')
  assert.match(rootLayout, /<LeaveGuardProvider>/)
})
