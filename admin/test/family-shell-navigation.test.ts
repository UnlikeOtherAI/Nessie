import assert from 'node:assert/strict'
import test from 'node:test'
import i18n from 'i18next'
import {
  FAMILY_HOME_PATH,
  FAMILY_NAVIGATION,
  FAMILY_SECTIONS,
  FAMILY_SECTION_IDS,
  familyPresentation,
  familySectionOf,
  familySectionVisible,
  familyViewer,
  isFamilySurfaceSection,
  presentationOf,
  type FamilyViewer,
} from '../src/navigation/family-sections'
import { familyNavItems, familyPhoneTabs } from '../src/navigation/family-nav-items'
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
  // A child may open what another grown-up may; their presentation decides which of it is in reach.
  assert.deepEqual(opens(child), opens(grownUp))
  assert.equal(familyViewer({ user: { roleIds: ['owner'] } } as never).parent, true)
  assert.equal(familyViewer({ user: { roleIds: ['admin'] } } as never).parent, true)
  assert.equal(familyViewer({ user: { roleIds: ['member'] } } as never).parent, false)
  assert.equal(familyViewer(null).supervised, false)
})

test('a grown-up, a child and a young child are each given their own places, in their own order', () => {
  const ids = (viewer: FamilyViewer) => familyNavItems(viewer, (id) => id).map((item) => item.id)
  // A grown-up: the day's four tabs, then More. Setup has no entry for anybody.
  assert.deepEqual(ids(parent), ['family-home', 'family-chat', 'family-lists', 'family-calendar', 'family-helpers',
    'family-notes', 'family-safe', 'family-parents', 'family-me', 'family-help'])
  assert.equal(familyPhoneTabs(parent), 4)
  assert.deepEqual(ids(grownUp), ids(parent).filter((id) => id !== 'family-safe' && id !== 'family-parents'))
  // A child: helpers come second, and the grown-ups' places are not listed.
  assert.deepEqual(ids(child), ['family-home', 'family-helpers', 'family-chat', 'family-lists', 'family-calendar',
    'family-notes', 'family-me', 'family-help'])
  assert.equal(familyPhoneTabs(child), 4)
  // A young child: three places and no More.
  const young = { ...child, presentation: 'young' as const }
  assert.deepEqual(ids(young), ['family-home', 'family-helpers', 'family-chat'])
  assert.equal(familyPhoneTabs(young), 3)
  // Every place a presentation names is a section, and no presentation names Setup.
  for (const { more, tabs } of Object.values(FAMILY_NAVIGATION)) {
    for (const id of [...tabs, ...more]) assert.ok(FAMILY_SECTION_IDS.includes(id), id)
    assert.equal([...tabs, ...more].includes('setup'), false)
    assert.ok(tabs.length <= 4, 'a phone has four tabs and More')
  }
  const chat = familyNavItems(parent, (id) => id).find((item) => item.id === 'family-chat')
  assert.equal(chat?.isActive('/family/chat'), true)
  assert.equal(chat?.isActive('/family'), false)
  assert.equal(familySectionOf('family-setup')?.entry, 'none')
})

test('the presentation follows whether the member is supervised and their age band', () => {
  assert.equal(familyPresentation({ supervised: false }), 'grown-up')
  assert.equal(familyPresentation({ ageBand: '8-9', supervised: false }), 'grown-up')
  assert.equal(familyPresentation({ supervised: true }), 'child')
  assert.equal(familyPresentation({ ageBand: null, supervised: true }), 'child')
  for (const ageBand of ['under-6', '6-7'] as const) assert.equal(familyPresentation({ ageBand, supervised: true }), 'young')
  for (const ageBand of ['8-9', '10-12'] as const) assert.equal(familyPresentation({ ageBand, supervised: true }), 'child')
  // A teenager reads the grown-ups' layout; what they may do is still a supervised member's.
  for (const ageBand of ['13-15', '16-17'] as const) {
    assert.equal(familyPresentation({ ageBand, supervised: true }), 'grown-up')
  }
  const me = (context: object) => ({ context, user: { roleIds: ['member'] } }) as never
  assert.equal(familyViewer(me({ ageBand: '6-7', supervised: true })).presentation, 'young')
  assert.equal(familyViewer(me({ ageBand: '16-17', supervised: true })).supervised, true)
  assert.equal(presentationOf({ parent: false, supervised: true }), 'child')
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
