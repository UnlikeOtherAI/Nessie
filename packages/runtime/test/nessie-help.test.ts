import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { APP_PAGES, NessieHelpResultSchema } from '@nessie/schemas'
import { createGuideSource, GUIDE_LANGUAGES, guideLanguageFor } from '../src/nessie-help/guide-source.js'
import { createNessieHelp } from '../src/nessie-help/index.js'
import { buildSearchIndex, search, wordsOf } from '../src/nessie-help/search.js'

type Section = [id: string | null, heading: string, text: string]
const page = (path: string, title: string, sections: Section[], address?: string) => ({
  kind: 'docs', path: `/docs/${path}`, title, ...(address ? { address } : {}),
  sections: sections.map(([id, heading, text]) => ({ id, heading, text })),
})
const english = { pages: [
  page('people', 'People in your team', [
    [null, 'People in your team', 'See who is in your team, invite someone new and manage everyone.'],
    ['invite-someone', 'Invite someone', `Press Invite people. Choose Invite by email and enter the address. ${'Then wait. '.repeat(300)}`],
    ['switch-teams', 'Switch teams', 'Open the team switcher and choose another team.'],
  ]),
  page('your-settings', 'Your settings', [
    [null, 'Your settings', 'Change how Nessie looks and works for you.'],
    ['change-appearance', 'Change the appearance', 'Open Appearance and choose a Theme.'],
  ]),
  page('billing', 'Credits and billing', [[null, 'Credits and billing', 'Review the plan, buy credits.']]),
  { kind: 'article', path: '/blog/invite', title: 'Invite someone', sections: [{ id: null, heading: 'Invite someone', text: 'An article.' }] },
] }
const czech = { pages: [
  page('people', 'Lidé v týmu', [
    [null, 'Lidé v týmu', 'Podívejte se, kdo je v týmu.'],
    ['invite-someone', 'Pozvat někoho', 'Stiskněte Pozvat lidi.'],
    ['switch-teams', 'Přepnout tým', 'Otevřete přepínač týmů.'],
  ], '/cs/dokumentace/people'),
] }

const published = (options: { down?: () => boolean; now?: () => number } = {}) => {
  const asked: string[] = []
  const source = createGuideSource({ now: options.now, fetchGuide: async (url) => {
    asked.push(url)
    if (options.down?.()) throw new Error('offline')
    const body = url.endsWith('/en-us.json') ? english : url.endsWith('/cs.json') ? czech : null
    return new Response(body ? JSON.stringify(body) : 'missing', { status: body ? 200 : 404 })
  } })
  return { asked, help: createNessieHelp(source) }
}

test('a question brings the steps and the page to open', async () => {
  const answer = NessieHelpResultSchema.parse(await published().help({ query: 'add a colleague' }))
  assert.equal(answer.guide[0]?.id, 'people#invite-someone')
  assert.match(answer.guide[0]!.text, /^Press Invite people\./)
  assert.equal(answer.guide[0]!.truncated, true, 'a long section says there is more')
  assert.equal(answer.guide[0]!.url, 'https://nessie.works/docs/people#invite-someone')
  assert.equal(answer.pages[0]?.path, '/admin/people')
  assert.ok(answer.guide.every((section) => !section.url.includes('/blog/')), 'articles are not instructions')
})

test('the steps are found in English and read in the language of the person, with its own address', async () => {
  const { help } = published()
  for (const language of ['cs', 'cs-CZ', 'CS_cz']) {
    const answer = await help({ query: 'invite coworker', language })
    assert.equal(answer.language, 'cs')
    assert.equal(answer.guide[0]?.text, 'Stiskněte Pozvat lidi.')
    assert.equal(answer.guide[0]?.url, 'https://nessie.works/cs/dokumentace/people#invite-someone')
  }
})

test('a section and a page can be read, and no question lists everything', async () => {
  const { help } = published()
  const section = await help({ section: 'people#switch-teams' })
  assert.deepEqual(section.guide.map(({ id }) => id), ['people#switch-teams'])
  assert.deepEqual(section.more.map(({ id }) => id), ['people', 'people#invite-someone'])
  const whole = await help({ section: 'people' })
  assert.ok(whole.pages.some(({ path }) => path === '/admin/people'))
  assert.deepEqual((await help({ section: 'people#nothing-here' })).guide, [])
  const all = await help({})
  assert.equal(all.pages.length, APP_PAGES.length)
  assert.deepEqual(all.more.map(({ id }) => id), ['people', 'your-settings', 'billing'])
})

test('an unreachable guide still answers with pages, keeps its last copy, and is asked again later', async () => {
  let down = true
  let now = 0
  const { asked, help } = published({ down: () => down, now: () => now })
  const first = await help({ query: 'invite colleague' })
  assert.equal(first.guideAvailable, false)
  assert.deepEqual(first.guide, [])
  assert.equal(first.pages[0]?.path, '/admin/people')
  await help({ query: 'invite colleague' })
  assert.equal(asked.length, 1, 'not asked on every question while it is down')
  down = false
  now += 6 * 60_000
  assert.equal((await help({ query: 'invite colleague' })).guideAvailable, true)
  down = true
  now += 61 * 60_000
  const kept = await help({ query: 'invite colleague' })
  assert.equal(kept.guide[0]?.id, 'people#invite-someone', 'the last copy answers')
  assert.equal(asked.length, 3)
})

test('questions at the same moment read the guide once', async () => {
  const { asked, help } = published()
  await Promise.all([help({ query: 'theme' }), help({ query: 'credits' }), help({})])
  assert.equal(asked.length, 1)
})

test('languages follow the website', () => {
  const declared = readFileSync(new URL('../../../web/src/i18n/locales.ts', import.meta.url), 'utf8')
  const codes = [...declared.slice(declared.indexOf('export const LOCALES')).matchAll(/(?:ltr\(|code: )'([a-z-]+)'/gu)]
    .map((match) => match[1])
  assert.deepEqual([...GUIDE_LANGUAGES].sort(), codes.sort())
  assert.equal(guideLanguageFor('pt-BR'), 'pt')
  assert.equal(guideLanguageFor('nb-NO'), 'no')
  assert.equal(guideLanguageFor('zh-Hant-TW'), 'zh')
  assert.equal(guideLanguageFor('en'), 'en-us')
  assert.equal(guideLanguageFor('vi'), 'en-us', 'a language the guide lacks is answered in English')
  assert.equal(guideLanguageFor(undefined), 'en-us')
})

test('search reads accents, word forms and scripts without spaces', () => {
  const index = buildSearchIndex([
    { item: 'settings', fields: [['Změna nastavení vzhledu', 1]] },
    { item: 'invite', fields: [['Inviting colleagues to a team', 1]] },
    { item: 'board', fields: [['ボードを作成する', 1]] },
  ] as const)
  const first = (query: string) => search(index, query)[0]?.item
  assert.equal(first('nastaveni'), 'settings')
  assert.equal(first('how do I invite a colleague'), 'invite')
  assert.equal(first('ボード'), 'board')
  assert.deepEqual(search(index, 'zebra'), [])
  assert.equal(first('to a'), 'invite', 'a question of nothing but small words, like "to do", still finds them')
  assert.deepEqual(wordsOf('Ünïcode 2FA!'), ['unicode', '2fa'])
})
