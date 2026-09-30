import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { SCREEN_BAR_ICONS } from '@nessie/screen-bar'
import { ICONS } from '../src/components/primitives/icons/registry'

test('every screen bar name is a registered web icon', () => {
  for (const name of Object.keys(SCREEN_BAR_ICONS)) assert.ok(Object.hasOwn(ICONS, name), name)
})

test('header authoring and rendering have one named icon vocabulary', () => {
  const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
  const types = read('components/shared/page-header-action-types.ts')
  assert.match(types, /icon\?: ScreenBarIcon/)
  assert.doesNotMatch(types, /IconDefinition|LucideIcon|outlineIcon|barIcon/)
  for (const file of ['ResponsivePageHeader.tsx', 'PageHeaderMenu.tsx']) {
    const renderer = read(`components/shared/${file}`)
    assert.match(renderer, /<Icon /)
    assert.doesNotMatch(renderer, /FontAwesomeIcon|from 'lucide-react'|outlineIcon|barIcon/)
  }
  const converter = read('components/shared/screen-bar-actions.ts')
  assert.match(converter, /icon: action\.icon \?\? null/)
  assert.match(converter, /icon: item\.icon \?\? null/)
})
