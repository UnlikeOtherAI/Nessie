import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { NESSIE_RECRUIT_ACCESS } from '@nessie/schemas'
import type { TFunction } from 'i18next'

import { recruitAccessWords } from '../src/components/features/recruits/recruit-access-words'
import { recruitSetupView } from '../src/components/features/recruits/recruit-setup-view'
import { helperAccessLabel } from '../src/family/helpers/helper-access'

/*
 * What a recruit's job needs, as both interfaces show it
 * (docs/standards/nessie-recruits.md → "Access"): one setup row per access,
 * given or taken on the row itself, the work words in every admin language and
 * the family's in English and Czech, each different from the next.
 */

type Catalog = Record<string, unknown>
const catalog = (locale: string, namespace: string): Catalog => JSON.parse(readFileSync(
  new URL(`../src/i18n/locales/${locale}/${namespace}.json`, import.meta.url), 'utf8')) as Catalog

const translator = <N extends string>(words: Catalog) => ((key: string, values?: Record<string, unknown>) => {
  const found = key.split('.').reduce<unknown>((node, part) => (node as Catalog | undefined)?.[part], words)
  assert.equal(typeof found, 'string', `missing ${key}`)
  return (found as string).replace(/\{\{(\w+)\}\}/gu, (_, name: string) => String(values?.[name]))
}) as unknown as TFunction<N>

const AGENT = '7a000000-0000-4000-8000-000000000001'

test('each access is one row of its own, with no link: it is given or taken on the row', () => {
  const view = recruitSetupView({ items: [
    { access: 'lists', canAct: true, done: true, kind: 'access' },
    { access: 'browser', canAct: false, done: false, kind: 'access' },
    { done: false, kind: 'skill_published', skillId: null },
  ], recruitKey: 'basil' }, AGENT)
  assert.equal(view.kind, 'rows')
  if (view.kind !== 'rows') return
  assert.deepEqual(view.rows.map((row) => [row.id, row.access, row.href, row.canAct, row.done]), [
    ['access:lists', 'lists', null, true, true],
    ['access:browser', 'browser', null, false, false],
    ['skill_published', null, '/admin/advanced/skills', true, false],
  ])
  const allHeld = recruitSetupView({ items: [{ access: 'lists', canAct: true, done: true, kind: 'access' }],
    recruitKey: 'basil' }, AGENT)
  assert.equal(allHeld.kind, 'ready', 'everything given is the ready line')
})

test('the work words exist in every admin language, and each access says something different', () => {
  for (const locale of ['en-GB', 'en-US', 'cs', 'de', 'es', 'fr', 'it']) {
    const t = translator<'recruits'>(catalog(locale, 'recruits'))
    const offers = NESSIE_RECRUIT_ACCESS.map((access) => recruitAccessWords(access, t))
    assert.equal(new Set(offers.map((words) => words.offer)).size, NESSIE_RECRUIT_ACCESS.length, locale)
    for (const words of offers) assert.ok(words.ask && words.done && words.todo, locale)
  }
})

test('the family words exist in English and Czech, in family words', () => {
  for (const locale of ['en-GB', 'cs']) {
    const t = translator<'family-helpers'>(catalog(locale, 'family-helpers'))
    const labels = NESSIE_RECRUIT_ACCESS.map((access) => helperAccessLabel(access, t))
    assert.equal(new Set(labels).size, NESSIE_RECRUIT_ACCESS.length, locale)
    for (const label of labels) assert.doesNotMatch(label, /\b(team|agent|board|channel|ticket)\b/iu, label)
    assert.ok(t('access.willBeAble', { name: 'Basil' }).includes('Basil'))
  }
})
