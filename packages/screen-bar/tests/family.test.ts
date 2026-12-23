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

test('the screens the page keeps have no native section', () => {
  for (const path of [
    '/family', `/family/chat/${id}`, '/family/chat/new', '/family/helpers', '/family/notes', `/family/notes/${id}`,
    '/family/safe', '/family/setup', '/family/setup/children', '/family/parents', '/family/parents/people',
    '/family/parents/plan', `/family/parents/children/${id}`, `/family/parents/children/${id}/chats/${id}`,
    '/family/me', '/family/help', '/channels', '/family-plan', '/familyx',
  ]) assert.equal(familySectionOf(path), null, path)
})

test('every section has an address, and every address a listed section', () => {
  const routed = new Set(NATIVE_FAMILY_ROUTES.map(route => route.section))
  assert.deepEqual([...routed].sort(), [...NATIVE_FAMILY_SECTIONS].sort())
})

test('a query the native screen does not read keeps the address on the page', () => {
  assert.equal(nativeFamilyQueryAllowed('lists', ''), true)
  assert.equal(nativeFamilyQueryAllowed('lists', 'x=1'), false)
  assert.equal(nativeFamilyQueryAllowed('chats', 'tab=mine'), false)
  assert.equal(nativeFamilyQueryAllowed('calendar', 'new=2026-12-24'), true)
  assert.equal(nativeFamilyQueryAllowed('calendar', 'new=tomorrow'), false)
  assert.equal(nativeFamilyQueryAllowed('calendar', 'new=2026-12-24&new=2026-12-25'), false)
  assert.equal(nativeFamilyQueryAllowed('calendar', 'new=2026-12-24&x=1'), false)
  assert.equal(nativeFamilyQueryAllowed('list', 'item=1'), false)
})

test('an address is native only whole: path, query and no fragment', () => {
  assert.equal(isNativeFamilyAddress('/family/lists'), 'lists')
  assert.equal(isNativeFamilyAddress('/family/calendar?new=2026-12-24'), 'calendar')
  assert.equal(isNativeFamilyAddress('/family/calendar?week=2'), null)
  assert.equal(isNativeFamilyAddress('/family/lists#top'), null)
  assert.equal(isNativeFamilyAddress('family/lists'), null)
  assert.equal(isNativeFamilyAddress('/family//lists'), null)
  assert.equal(isNativeFamilyAddress('/family/safe'), null)
})

test('Android draws the same family addresses', () => {
  assert.equal(isComposePage('/family/lists'), true)
  assert.equal(isComposePage(`/family/lists/${id}`), true)
  assert.equal(isComposePage('/family/calendar?new=2026-12-24'), true)
  assert.equal(isComposePage('/family/calendar?week=2'), false)
  assert.equal(isComposePage('/family'), false)
  assert.equal(isComposePage('/family/safe'), false)
  assert.equal(isComposePage(`/family/chat/${id}`), false)
})

const native = (file: string) => {
  try { return readFileSync(new URL(`../../../mobile/modules/nessie-chat/${file}`, import.meta.url), 'utf8') } catch { return null }
}

test('Swift and Kotlin name the same sections as the table', () => {
  const swift = native('ios/Family/FamilyRoute.swift')
  const kotlin = native('android/src/main/java/works/nessie/chat/family/FamilyRoute.kt')
  assert.ok(swift, 'FamilyRoute.swift is missing')
  assert.ok(kotlin, 'FamilyRoute.kt is missing')
  const swiftCases = [...swift.matchAll(/^\s*case (\w+)\s*$/gm)].map(match => match[1])
  const kotlinCases = [...kotlin.matchAll(/^\s*(\w+)\("(\w+)"\),?;?\s*$/gm)].map(match => match[2])
  assert.deepEqual(swiftCases.sort(), [...NATIVE_FAMILY_SECTIONS].sort())
  assert.deepEqual(kotlinCases.sort(), [...NATIVE_FAMILY_SECTIONS].sort())
})
