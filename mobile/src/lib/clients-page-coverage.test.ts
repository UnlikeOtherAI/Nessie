import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { URL } from 'node:url'
import { test } from 'node:test'

test('the iOS dispatcher covers each Clients page, connected mailbox and calendar', () => {
  const source = (relative: string) => readFileSync(new URL(relative, import.meta.url), 'utf8')
  const routes = (file: string) =>
    Array.from(source(file).matchAll(/\bpath:\s*'([^']+)'/g), ([, value]) => value)
  const clients = routes('../../../admin/src/router-clients-routes.tsx')
  const related = routes('../../../admin/src/router.tsx').filter((path) =>
    path === '/calendar' || path === '/mail' || path.startsWith('/mail/'))
  const native = source('../../modules/nessie-chat/ios/ClientsPageRoute.swift')
  const templates = Array.from(native.matchAll(/"(\/(?:comms\/[^"]+|mail(?:\/[^"]+)?|calendar))"/g),
    ([, value]) => value)
  assert.deepEqual(templates.sort(), [...clients, ...related].sort())
})
