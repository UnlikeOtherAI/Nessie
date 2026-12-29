import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { APP_PAGES, isAppPagePath } from '@nessie/schemas'
import { collectDeclaredRouterPaths, toSamplePathname } from '../../scripts/lint-navigation-surfaces.mjs'
import { adminNavItemTranslationKey } from '../src/layouts/admin-shell/admin-nav-items'
import { OUTSIDE_STACK_PATHS, matchSurface } from '../src/navigation/surfaces'

/**
 * Where an agent sends nobody (docs/standards/help-and-navigation.md). A new
 * page with a fixed address goes into `APP_PAGES`, or in here under its reason.
 */
const NOT_A_PLACE_TO_SEND_SOMEBODY: Record<string, readonly string[]> = {
  'It forwards to a page that is listed': [
    '/', '/admin', '/admin/keys', '/admin/organization', '/channels/threads', '/comms', '/finance', '/finance/live/issuer', '/mail', '/settings',
    '/settings/hubspot', '/settings/keys', '/settings/usage', '/threads', '/unread-messages',
  ],
  'A filter or a step inside a page that is listed': [
    '/admin/automations/batch-jobs/new', '/admin/billing/cycles', '/admin/computers/sessions',
    '/admin/email-addresses/new', '/admin/phone-numbers/new', '/admin/site-agents/new',
    '/dev/deeptest/agreement', '/dev/deeptest/example',
    '/channels/inbox/all', '/channels/inbox/direct', '/channels/inbox/shared', '/comms/accounts/connect',
    '/finance/live/*', '/finance/live/credits/preparations', '/finance/live/drafts',
    '/finance/live/general-ledger/accounts/new', '/finance/live/invoices/preparations',
    '/finance/live/me/receipts/new', '/finance/live/payroll/people/import',
    '/finance/live/payroll/people/new', '/finance/live/payroll/runs/new',
  ],
  'Only the people who run the installation use it': [
    '/admin/advanced/access-rules', '/admin/advanced/agent-store-review', '/admin/advanced/agent-templates',
    '/admin/advanced/announcements', '/admin/advanced/browsers', '/admin/advanced/debug',
    '/admin/advanced/health', '/admin/advanced/model-profiles', '/admin/advanced/models',
    '/admin/advanced/pricing', '/admin/advanced/push', '/admin/advanced/safeguarding',
    '/admin/advanced/skills', '/admin/advanced/super-users', '/admin/advanced/telemetry',
    '/admin/advanced/tool-feedback',
  ],
}

const declared: string[] = collectDeclaredRouterPaths()
const withFixedAddress = declared.filter((path) => !path.includes(':')
  && !OUTSIDE_STACK_PATHS.includes(path)
  // The family app has its own frame, and agents there get no help tool.
  && path !== '/family' && !path.startsWith('/family/')
  // The same pages as `/settings/*`, reached from Admin.
  && !path.startsWith('/admin/personal/'))

test('every page with a fixed address is one an agent can name, or is left out for a stated reason', () => {
  assert.ok(withFixedAddress.length > 100, 'router paths were not extracted')
  const leftOut = Object.values(NOT_A_PLACE_TO_SEND_SOMEBODY).flat()
  const listed = APP_PAGES.map((page) => page.path)
  assert.equal(new Set(listed).size, listed.length, 'a page is listed twice')
  assert.deepEqual(listed.filter((path) => leftOut.includes(path)), [])
  assert.deepEqual([...listed, ...leftOut].sort(), [...withFixedAddress].sort())
})

test('every listed page is a screen of its own that a link can open', () => {
  for (const { path } of APP_PAGES) {
    assert.ok(isAppPagePath(path), path)
    const surface = matchSurface(toSamplePathname(path))?.surface
    assert.ok(surface, path)
    assert.notEqual(surface.type, 'redirect', path)
  }
})

test('an agent calls a page what the menu calls it', () => {
  const shell = JSON.parse(readFileSync(
    new URL('../src/i18n/locales/en-US/shell.json', import.meta.url), 'utf8',
  )) as Record<string, unknown>
  const label = (key: string): unknown =>
    key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], shell)
  // Two menus have a "Channels"; on its own the name has to say which.
  const named: Record<string, string> = { '/comms/accounts': 'Client channels' }
  let compared = 0
  for (const page of APP_PAGES) {
    const key = adminNavItemTranslationKey(page.path)
    if (!key) continue
    compared += 1
    assert.equal(page.name, named[page.path] ?? label(key), page.path)
  }
  assert.ok(compared > 20)
})
