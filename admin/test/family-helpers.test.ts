import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { NESSIE_RECRUIT_KEYS } from '@nessie/schemas'
import type { TFunction } from 'i18next'

import { FAMILY_HELPERS } from '../src/family/shell'
import {
  helperAudienceLabel,
  helperCopy,
  isFamilyRecruitKey,
  type FamilyRecruitKey,
} from '../src/family/helpers/helper-copy'
import { familyConversationPath } from '../src/family/helpers/useHelperChat'

/*
 * The Helpers page's pure parts: which recruits are a family's, the words each
 * card shows in both languages, who a helper is for, and where its chat opens.
 */

type Catalog = Record<string, unknown>
const catalog = (locale: string): Catalog => JSON.parse(readFileSync(
  new URL(`../src/i18n/locales/${locale}/family-helpers.json`, import.meta.url), 'utf8')) as Catalog

/** A `t` over one catalog, filling `{{name}}` placeholders, enough to read the keys back. */
const translator = (words: Catalog) => ((key: string, values?: Record<string, unknown>) => {
  const found = key.split('.').reduce<unknown>((node, part) => (node as Catalog | undefined)?.[part], words)
  assert.equal(typeof found, 'string', `missing ${key}`)
  return (found as string).replace(/\{\{(\w+)\}\}/gu, (_, name: string) => String(values?.[name]))
}) as unknown as TFunction<'family-helpers'>

const FAMILY = NESSIE_RECRUIT_KEYS.filter(isFamilyRecruitKey)

test('every recruit but the work one is a family helper, and each has a portrait', () => {
  assert.deepEqual(NESSIE_RECRUIT_KEYS.filter((key) => !isFamilyRecruitKey(key)), ['sales-director'])
  for (const key of FAMILY) assert.ok((FAMILY_HELPERS as readonly string[]).includes(key), key)
})

test('each helper has its job and what it does in English and Czech', () => {
  for (const locale of ['en-GB', 'cs']) {
    const t = translator(catalog(locale))
    for (const key of FAMILY as FamilyRecruitKey[]) {
      const copy = helperCopy(key, t)
      assert.ok(copy.job.length > 0 && copy.about.length > 0, `${locale} ${key}`)
    }
  }
})

test('a helper\'s chip names its age when it has one, else who it is for', () => {
  const t = translator(catalog('en-GB'))
  assert.equal(helperAudienceLabel({ minimumAge: 8, offeredTo: 'supervised' }, t), 'Ages 8+')
  assert.equal(helperAudienceLabel({ minimumAge: null, offeredTo: 'adults' }, t), 'Grown-ups')
  assert.equal(helperAudienceLabel({ minimumAge: null, offeredTo: 'supervised' }, t), 'Children')
  assert.equal(helperAudienceLabel({ minimumAge: null, offeredTo: 'everyone' }, t), 'Everyone')
  assert.equal(helperAudienceLabel({ minimumAge: 10, offeredTo: 'supervised' }, translator(catalog('cs'))), 'Od 10 let')
})

test('a helper\'s chat opens in the family\'s Chat, naming the conversation', () => {
  assert.equal(familyConversationPath('7d4e2b1c-0000-4000-8000-000000000001'),
    '/family/chat?conversation=7d4e2b1c-0000-4000-8000-000000000001')
})
