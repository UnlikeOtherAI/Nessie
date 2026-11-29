import assert from 'node:assert/strict'
import test from 'node:test'
import i18n from 'i18next'
import {
  FAMILY_HOME_PATH,
  FAMILY_SECTIONS,
  FAMILY_SECTION_IDS,
  familySectionOf,
  familySectionVisible,
  familyViewer,
  isFamilySurfaceSection,
} from '../src/navigation/family-sections'
import { familyNavItems } from '../src/navigation/family-nav-items'
import { matchSurface } from '../src/navigation/surfaces'
import { isPhoneTabRoot } from '../src/navigation/phone-navigation'
import { catalogBackend } from '../src/i18n/i18n'
import { interfaceLanguages, namespaceScope } from '../src/i18n/interface-languages'

const parent = { parent: true, supervised: false }
const grownUp = { parent: false, supervised: false }
const child = { parent: false, supervised: true }

test('the declared section list and the registry agree, in order', () => {
  assert.deepEqual(FAMILY_SECTIONS.map((entry) => entry.id), [...FAMILY_SECTION_IDS])
})

test('every family section is a tab root at its own /family address, owned by its own section', () => {
  for (const entry of FAMILY_SECTIONS) {
    assert.ok(entry.path === FAMILY_HOME_PATH || entry.path.startsWith(`${FAMILY_HOME_PATH}/`), entry.path)
    const matched = matchSurface(entry.path)
    assert.equal(matched?.surface.section, `family-${entry.id}`, entry.path)
    assert.equal(matched?.surface.root, entry.path)
    assert.equal(isPhoneTabRoot(entry.path), true, entry.path)
  }
})

test('no work route is classified as a family section, and no family address as work', () => {
  for (const path of ['/channels', '/projects', '/finance/live', '/dev/failing-ci', '/admin/agents', '/knowledge-base', '/search', '/settings/profile']) {
    assert.equal(isFamilySurfaceSection(matchSurface(path)?.surface.section), false, path)
  }
  assert.equal(matchSurface('/familyx'), null)
})

test('Safe and Parents are for parents only; the supervised gate is one fact away', () => {
  const opens = (viewer: typeof parent) => FAMILY_SECTIONS
    .filter((entry) => familySectionVisible(entry, viewer)).map((entry) => entry.id)
  assert.deepEqual(opens(parent), [...FAMILY_SECTION_IDS])
  assert.deepEqual(opens(grownUp), FAMILY_SECTION_IDS.filter((id) => id !== 'safe' && id !== 'parents'))
  // Nothing marks a member supervised yet; a later tranche sets it in familyViewer.
  assert.deepEqual(opens(child), opens(grownUp))
  assert.equal(familyViewer({ user: { roleIds: ['owner'] } } as never).parent, true)
  assert.equal(familyViewer({ user: { roleIds: ['admin'] } } as never).parent, true)
  assert.equal(familyViewer({ user: { roleIds: ['member'] } } as never).parent, false)
  assert.equal(familyViewer(null).supervised, false)
})

test('navigation items carry the sections with an entry, Me last and Setup never', () => {
  const ids = familyNavItems(parent, (id) => id).map((item) => item.id)
  assert.deepEqual(ids, ['family-home', 'family-chat', 'family-lists', 'family-calendar', 'family-notes',
    'family-helpers', 'family-safe', 'family-parents', 'family-me'])
  const forGrownUp = familyNavItems(grownUp, (id) => id).map((item) => item.id)
  assert.equal(forGrownUp.includes('family-safe'), false)
  assert.equal(forGrownUp.includes('family-parents'), false)
  const chat = familyNavItems(parent, (id) => id).find((item) => item.id === 'family-chat')
  assert.equal(chat?.isActive('/family/chat'), true)
  assert.equal(chat?.isActive('/family'), false)
  assert.equal(familySectionOf('family-setup')?.entry, 'none')
})

test('family namespaces are scoped to British English and Czech, and a family offers those two', () => {
  assert.deepEqual([...namespaceScope('family-home')?.languages ?? []], ['en-GB', 'cs'])
  assert.equal(namespaceScope('channels'), null)
  assert.deepEqual(interfaceLanguages('family').map((language) => language.code), ['en-GB', 'cs'])
  assert.equal(interfaceLanguages('work').length, 7)
})

const read = (language: string, namespace: string) => new Promise<unknown>((resolve, reject) => {
  catalogBackend.read(language, namespace, (error, resources) => error ? reject(error) : resolve(resources))
})

test('a language without a family namespace reads it in English; Czech has its own', async () => {
  const english = await read('en-GB', 'family-home') as { title: string }
  assert.deepEqual(await read('de', 'family-home'), english)
  assert.deepEqual(await read('en-US', 'family-shell'), await read('en-GB', 'family-shell'))
  assert.notDeepEqual(await read('cs', 'family-home'), english)
  assert.equal(i18n.isInitialized, true)
})
