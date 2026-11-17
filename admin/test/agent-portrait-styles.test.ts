import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { AGENT_AVATAR_BACKGROUND_COLORS, AGENT_AVATAR_PRESETS } from '@nessie/schemas'

import {
  AGENT_PORTRAITS_PATH,
  CUSTOM_PORTRAIT_EXAMPLE,
  PORTRAIT_CHOICES,
  PORTRAIT_EXAMPLES,
  ownPortraitStyle,
  portraitStyleInForce,
} from '../src/components/features/agent-portraits/portrait-styles.js'
import type { ResolvedSetting } from '../src/facades/settings/hooks.js'
import { portraitsDoorway } from '../src/pages/settings/team/team-setting-doorways.js'

const setting = (patch: Partial<ResolvedSetting>): ResolvedSetting => ({
  canEdit: true, key: 'agentAvatar.style', lockedAtScope: null, lockedHere: false, setAtScope: null, value: null, ...patch,
})

const publicFile = (src: string) => fileURLToPath(new URL(`../public${src}`, import.meta.url))

test('every house style is offered with two real examples on two palette colours, then Custom', () => {
  assert.deepEqual(PORTRAIT_CHOICES, [...AGENT_AVATAR_PRESETS, 'custom'])
  const palette = new Set<string>(AGENT_AVATAR_BACKGROUND_COLORS)
  for (const preset of AGENT_AVATAR_PRESETS) {
    const [first, second] = PORTRAIT_EXAMPLES[preset]
    // Two different tile colours side by side: no style implies one fixed background.
    assert.notEqual(first.background, second.background, `${preset} shows two backgrounds`)
    for (const example of [first, second]) {
      assert.ok(palette.has(example.background), `${example.background} is a tile colour`)
      assert.ok(existsSync(publicFile(example.src)), `${example.src} exists`)
    }
  }
  assert.ok(existsSync(publicFile(CUSTOM_PORTRAIT_EXAMPLE.src)))
})

test('the style in force is the stored one, and the house default when nothing usable is stored', () => {
  assert.deepEqual(portraitStyleInForce(undefined), { preset: 'friendly-professionals' })
  assert.deepEqual(portraitStyleInForce(setting({ value: 'cartoon' })), { preset: 'friendly-professionals' })
  assert.deepEqual(
    portraitStyleInForce(setting({ setAtScope: 'team', value: { preset: 'woodland-guides' } })),
    { preset: 'woodland-guides' },
  )
  assert.deepEqual(
    portraitStyleInForce(setting({ setAtScope: 'team', value: { custom: 'Felt puppets', preset: 'custom' } })),
    { custom: 'Felt puppets', preset: 'custom' },
  )
})

test('a level owns a style only when the value was set at that level', () => {
  const inherited = setting({ setAtScope: 'organization', value: { preset: 'retro-helpers' } })
  assert.equal(ownPortraitStyle(inherited, 'team'), null)
  assert.deepEqual(ownPortraitStyle(inherited, 'organization'), { preset: 'retro-helpers' })
})

test('the team’s Overrides row opens Appearance › Agent portraits for everybody', () => {
  // The page is one page for everybody: a reader sees the style in force and whom to ask.
  assert.deepEqual(portraitsDoorway(), { href: AGENT_PORTRAITS_PATH })
  assert.equal(AGENT_PORTRAITS_PATH, '/admin/personal/appearance?tab=portraits')
})
