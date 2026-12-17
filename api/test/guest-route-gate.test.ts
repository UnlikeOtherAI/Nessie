import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

/**
 * Every route a project guest may call (docs/plans/2026-12-17-project-guests).
 * The auth hook refuses a guest everywhere else, so opening a route to guests
 * is a decision made here, in review, never by copying a route's config.
 */
const GUEST_ROUTES = [
  'DELETE /api/auth/sessions/:sessionId',
  'GET /api/auth/me',
  'GET /api/auth/sessions',
  'GET /api/hosts/address',
  'GET /api/hosts/team',
  'GET /api/v1/messaging/push/web/config',
  'PATCH /api/auth/me/preferences',
  'POST /api/auth/tenant-handoff',
  'POST /api/auth/uoa/team',
  'POST /api/v1/identity/presence/heartbeat',
  'POST /api/v1/identity/push-surfaces/heartbeat',
  'POST /api/v1/messaging/push/web/logout',
  'POST /api/v1/messaging/push/web/subscribe',
  'POST /api/v1/messaging/push/web/unsubscribe',
  'PUT /api/v1/identity/presence/me',
]

const sourceRoot = fileURLToPath(new URL('../src', import.meta.url))

const sourceFiles = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const path = join(dir, entry.name)
  if (entry.isDirectory()) return sourceFiles(path)
  return entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts') ? [path] : []
})

test('only the committed routes are opened to project guests', () => {
  const opened: string[] = []
  const unplaced: string[] = []
  for (const file of sourceFiles(sourceRoot)) {
    readFileSync(file, 'utf8').split('\n').forEach((line, index) => {
      if (!/\bguest:\s*true\b/.test(line)) return
      // The flag sits on the registration line, so the route it opens is never in doubt.
      const route = /\bapp\.(get|post|put|patch|delete)\(\s*'([^']+)'/.exec(line)
      if (route) opened.push(`${route[1]!.toUpperCase()} ${route[2]}`)
      else unplaced.push(`${relative(sourceRoot, file)}:${index + 1}`)
    })
  }
  assert.deepEqual(unplaced, [], 'set `guest: true` on the line that registers the route')
  assert.deepEqual(opened.sort(), [...GUEST_ROUTES].sort())
})
