import assert from 'node:assert/strict'
import test from 'node:test'
import { SCREEN_BAR_ICONS } from '@nessie/screen-bar'
import { ICONS } from '../src/components/primitives/icons/registry'

test('every screen bar name is a registered web icon', () => {
  for (const name of Object.keys(SCREEN_BAR_ICONS)) assert.ok(Object.hasOwn(ICONS, name), name)
})
