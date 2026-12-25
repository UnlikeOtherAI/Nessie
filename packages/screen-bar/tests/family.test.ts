import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import {
  NATIVE_FAMILY_ROUTES,
  NATIVE_FAMILY_SECTIONS,
  familySectionOf,
  isComposePage,
  isNativeFamilyAddress,
  nativeFamilyQueryAllowed,
} from '../src/index'

const id = '11111111-1111-4111-8111-111111111111'

test('every family address a native screen stands for names its section', () => {
  assert.equal(familySectionOf('/family/chat'), 'chats')
  assert.equal(familySectionOf('/family/chat/'), 'chats')
  assert.equal(familySectionOf('/family/lists'), 'lists')
  assert.equal(familySectionOf(`/family/lists/${id}`), 'list')
  assert.equal(familySectionOf('/family/calendar'), 'calendar')
})

test('every family address has a native screen', () => {
  for (const [path, section] of [
    ['/family', 'home'], [`/family/chat/${id}`, 'chat'], [`/family/chat/${id}/threads/${id}/replies/${id}`, 'chat'],
    ['/family/chat/new', 'newChat'], ['/family/helpers', 'helpers'], ['/family/notes', 'notes'],
    [`/family/notes/${id}`, 'note'], ['/family/more', 'more'], ['/family/safe', 'safe'], ['/family/setup', 'setup'],
    ['/family/setup/children', 'setup'], ['/family/parents', 'parents'], ['/family/parents/people', 'people'],
    ['/family/parents/plan', 'plan'], [`/family/parents/children/${id}`, 'child'],
    [`/family/parents/children/${id}/chats/${id}`, 'childChat'],
    [`/family/parents/children/${id}/memories`, 'childMemories'],
    ['/family/me', 'me'], ['/family/help', 'help'],
  ] as const) assert.equal(familySectionOf(path), section, path)
})

test('an address outside the family has no family screen', () => {
  for (const path of ['/channels', '/family-plan', '/familyx', '/family/unknown', '/family/chat/new/x']) {
    assert.equal(familySectionOf(path), null, path)
  }
})

test('every section has an address, and every address a listed section', () => {
  const routed = new Set(NATIVE_FAMILY_ROUTES.map(route => route.section))
  assert.deepEqual([...routed].sort(), [...NATIVE_FAMILY_SECTIONS].sort())
})

test('a query the native screen does not read is refused', () => {
  assert.equal(nativeFamilyQueryAllowed('lists', ''), true)
  assert.equal(nativeFamilyQueryAllowed('lists', 'x=1'), false)
  assert.equal(nativeFamilyQueryAllowed('chats', 'tab=mine'), false)
  assert.equal(nativeFamilyQueryAllowed('calendar', 'new=2026-12-24'), true)
  assert.equal(nativeFamilyQueryAllowed('calendar', 'new=tomorrow'), false)
  assert.equal(nativeFamilyQueryAllowed('calendar', 'new=2026-12-24&new=2026-12-25'), false)
  assert.equal(nativeFamilyQueryAllowed('calendar', 'new=2026-12-24&x=1'), false)
  assert.equal(nativeFamilyQueryAllowed('list', 'item=1'), false)
  assert.equal(nativeFamilyQueryAllowed('newChat', `person=${id}&person=${id}&helper=${id}`), true)
  assert.equal(nativeFamilyQueryAllowed('chat', `message=${id}`), true)
  assert.equal(nativeFamilyQueryAllowed('chat', 'message=latest'), false)
  assert.equal(nativeFamilyQueryAllowed('child', 'tab=rules'), true)
  assert.equal(nativeFamilyQueryAllowed('child', 'constructor=1'), false)
})

test('an address is native only whole: path, query and no fragment', () => {
  assert.equal(isNativeFamilyAddress('/family/lists'), 'lists')
  assert.equal(isNativeFamilyAddress('/family/calendar?new=2026-12-24'), 'calendar')
  assert.equal(isNativeFamilyAddress('/family/calendar?week=2'), null)
  assert.equal(isNativeFamilyAddress('/family/lists#top'), null)
  assert.equal(isNativeFamilyAddress('family/lists'), null)
  assert.equal(isNativeFamilyAddress('/family//lists'), null)
  assert.equal(isNativeFamilyAddress('/family/safe'), 'safe')
})

test('Android draws the same family addresses', () => {
  assert.equal(isComposePage('/family/lists'), true)
  assert.equal(isComposePage(`/family/lists/${id}`), true)
  assert.equal(isComposePage('/family/calendar?new=2026-12-24'), true)
  assert.equal(isComposePage('/family/calendar?week=2'), false)
  assert.equal(isComposePage('/family'), true)
  assert.equal(isComposePage('/family/safe'), true)
  assert.equal(isComposePage(`/family/chat/${id}`), true)
})

const native = (file: string) => {
  try { return readFileSync(new URL(`../../../mobile/modules/nessie-chat/${file}`, import.meta.url), 'utf8') } catch { return null }
}

test('Swift and Kotlin name the same sections as the table', () => {
  const swift = native('ios/Family/FamilyRoute.swift')
  const kotlin = native('android/src/main/java/works/nessie/chat/family/FamilyRoute.kt')
  assert.ok(swift, 'FamilyRoute.swift is missing')
  assert.ok(kotlin, 'FamilyRoute.kt is missing')
  // `self` is taken in Swift, and with it `me` reads badly there, so that section is called `myself`.
  const swiftCases = [...(/enum FamilySection[^{]*\{([\s\S]*?)\n\n/.exec(swift)?.[1] ?? '').matchAll(/^\s*case (.+)$/gm)]
    .flatMap(match => (match[1] ?? '').split(',')).map(name => name.trim()).map(name => name === 'myself' ? 'me' : name)
  // `list` is taken in Kotlin, so its section for one list is called OneList.
  const kotlinCases = (/enum class FamilySection \{([^;]+);/.exec(kotlin)?.[1] ?? '').split(',').map(name => name.trim())
    .map(name => ({ OneList: 'list', Myself: 'me' })[name] ?? name.charAt(0).toLowerCase() + name.slice(1))
  assert.deepEqual(swiftCases.sort(), [...NATIVE_FAMILY_SECTIONS].sort())
  assert.deepEqual(kotlinCases.sort(), [...NATIVE_FAMILY_SECTIONS].sort())
})
