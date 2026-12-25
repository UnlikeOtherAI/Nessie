import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import type { MeResponse } from '@nessie/schemas'
import * as React from 'react'
import { LANGUAGES } from '../src/i18n/languages'
import type { AdminMenuFacts, AdminMenuRead, AdminMenuWords } from '../src/pages/admin/native-admin/host/contract'

// Node's loader uses the classic transform for the Google mark in the settings list.
;(globalThis as typeof globalThis & { React: typeof React }).React = React
const { default: menus } = await import('../src/pages/admin/native-admin/host/menus')

const wordsOf = (locale: string): AdminMenuWords =>
  JSON.parse(readFileSync(new URL(`../src/i18n/locales/${locale}/shell.json`, import.meta.url), 'utf8')) as
    AdminMenuWords
const english = wordsOf('en-GB')

const person = (overrides: { roles?: string[]; guest?: boolean; local?: boolean } = {}): MeResponse => ({
  user: { id: 'ada', roleIds: overrides.roles ?? ['member'], superAdmin: false, safeguardingReviewer: false },
  context: { organizationId: 'org', teamId: 'team/1', ...(overrides.guest ? { standing: 'guest' } : {}) },
  auth: { providerId: 'one', providerType: overrides.local ? 'local' : 'uoa', autoRedirectToSso: false },
} as unknown as MeResponse)

const everything: AdminMenuFacts = {
  billing: { manage: true, usage: true }, organisation: true, teamDanger: true, failedRuns: 3,
}
const ids = (column: ReturnType<typeof menus.admin>) => column.entries.map(entry => entry.id)
const opens = (column: ReturnType<typeof menus.admin>) => column.entries.map(entry => entry.commands[0]?.id)

test('the Admin list has the rows, words and marks of the web menu', () => {
  const column = menus.admin(everything, { me: person({ roles: ['owner'] }), locale: 'en-GB', current: null }, english)
  assert.deepEqual([column.id, column.label], ['admin', 'Admin'])
  assert.deepEqual(column.entries.find(entry => entry.id === 'admin-home-workflows'), {
    id: 'admin-home-workflows', kind: 'row', depth: 0, title: 'Workflows', icon: 'automations',
    badge: '3', badgeLabel: 'Failed workflow runs: 3',
    commands: [{ id: 'open:/admin/automations?tab=workflows', label: 'Workflows', role: 'select', disabled: false }],
  })
  assert.ok(ids(column).includes('admin-home-phoneNumbers'))
  assert.ok(ids(column).includes('admin-home-enterprise'))
  assert.equal(column.entries.some(entry => entry.selected), false)
  // It reloads the web page, and there is none.
  assert.equal(ids(column).includes('full-refresh'), false)
})

test('rows that need an answer wait for it, and nothing is counted before it is read', () => {
  const input = { me: person(), locale: 'en-GB', current: null }
  const before = menus.admin(undefined, input, english)
  assert.ok(ids(before).includes('admin-home-agents'))
  assert.equal(before.entries.some(entry => entry.badge), false)
  assert.equal(ids(before).includes('admin-home-billing'), false)
  assert.equal(ids(before).includes('admin-home-advanced'), false)
  const after = menus.admin(everything, input, english)
  assert.ok(ids(after).includes('admin-home-billing'))
  assert.ok(ids(after).includes('admin-home-advanced'))
})

test('the row beside the list covers every screen of its group', () => {
  const at = (current: string) => menus.admin(everything, { me: person(), locale: 'en-GB', current }, english)
    .entries.filter(entry => entry.selected).map(entry => entry.id)
  assert.deepEqual(at('/admin/teams?page=2'), ['admin-home-people'])
  assert.deepEqual(at('/admin/automations/triggers/one#machine-access'), ['admin-home-workflows'])
  assert.deepEqual(at('/admin/personal/computers'), ['admin-home-computers'])
})

test('Your settings leaves out what a guest does not have', () => {
  const column = (guest: boolean, current: string | null = null) =>
    menus.settings({ me: person({ guest }), locale: 'en-GB', current }, english)
  assert.deepEqual(opens(column(false)), [
    'profile', 'notifications', 'appearance', 'status', 'google', 'accounts', 'computers', 'security',
  ].map(name => 'open:/settings/' + name))
  assert.deepEqual(opens(column(true)), ['profile', 'notifications', 'appearance', 'status', 'security']
    .map(name => 'open:/settings/' + name))
  assert.deepEqual(column(false, '/settings/accounts/mailbox:1').entries.filter(entry => entry.selected)
    .map(entry => entry.id), ['/settings/accounts'])
  // Google's mark is a picture. Every other row names one of the shared icons.
  assert.deepEqual(column(false).entries.filter(entry => !entry.icon).map(entry => [entry.id, entry.mark]),
    [['/settings/google', 'google']])
})

test('every language has words for every row', () => {
  for (const { code } of LANGUAGES) {
    const input = { me: person({ roles: ['owner'] }), locale: code, current: null }
    const words = wordsOf(code)
    for (const column of [menus.admin(everything, input, words), menus.settings(input, words)]) {
      for (const text of [column.label, ...column.entries.flatMap(entry => [entry.title, entry.badgeLabel ?? ''])]) {
        assert.doesNotMatch(text, /adminNav|overhaul|navigation\.|\{\{/, `${code}: ${text}`)
      }
    }
  }
})

const refusal = (status: number) => Object.assign(new Error('refused'), { status })
const server = (answers: Readonly<Record<string, unknown>>) => {
  const asked: string[] = []
  const answer = async (path: string): Promise<unknown> => {
    asked.push(path)
    const found = Object.entries(answers).find(([part]) => path.includes(part))?.[1]
    if (found instanceof Error) throw found
    return found
  }
  const get: AdminMenuRead = Object.assign(answer, { total: async (path: string) => Number(await answer(path)) })
  return { asked, get }
}

test('the reads are the ones the web menu makes', async () => {
  const { asked, get } = server({
    capability: { canManageBilling: false, canReadTeamUsage: true },
    organizations: { administration: { status: 'allowed' } },
    archive: { visible: true, canArchive: false }, 'workflow-runs': 4,
  })
  assert.deepEqual(await menus.read(get, { me: person() }), {
    billing: { manage: false, usage: true }, organisation: true, teamDanger: true, failedRuns: 4,
  })
  assert.ok(asked.includes('/api/v1/identity/teams/team%2F1/archive/access'))
  const local = server({ capability: refusal(404), organizations: {} })
  await menus.read(local.get, { me: person({ local: true }) })
  assert.equal(local.asked.some(path => path.includes('archive')), false)
})

test('a refusal takes a row away, and a read that failed keeps it', async () => {
  const offline = new TypeError('Network request failed')
  const { get } = server({ capability: refusal(403), organizations: offline, archive: offline, 'workflow-runs': 1 })
  assert.deepEqual(await menus.read(get, { me: person() }, everything), {
    billing: null, organisation: true, teamDanger: true, failedRuns: 1,
  })
  const dead = server({ capability: offline, organizations: offline, archive: offline, 'workflow-runs': offline })
  await assert.rejects(menus.read(dead.get, { me: person() }, everything), offline)
})
