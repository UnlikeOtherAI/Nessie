import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { HELP_CHAPTERS, helpChapters, helpChapterUrl } from '../src/family/help/chapters'
import { familyHelpSurfaces } from '../src/family/help/surfaces'
import { familyNavItems } from '../src/navigation/family-nav-items'
import type { FamilyViewer } from '../src/navigation/family-sections'

/**
 * Family Help: the chapters the app lists are the family website's own, each
 * person is shown the ones about what they can open, and a row opens the page
 * in the person's language.
 */

const web = (path: string) => readFileSync(new URL(`../../web/src/${path}`, import.meta.url), 'utf8')
const words = (language: string) => JSON.parse(readFileSync(
  new URL(`../src/i18n/locales/${language}/family-help.json`, import.meta.url), 'utf8')) as {
  chapters: Record<string, { line: string; title: string }>
}

test('every chapter is a heading of the family website\'s help page, in its order', () => {
  const page = web('family/help.tsx')
  const headings = [...page.matchAll(/\{ id: '([a-z-]+)', key: '([a-z]+)' \}/g)].map((match) => [match[1], match[2]])
  assert.deepEqual(HELP_CHAPTERS.map((chapter) => [chapter.id, chapter.key]), headings)
  // The site names each chapter in both languages; the app's row titles are the same words.
  for (const [language, site] of [['en-GB', 'en-gb'], ['cs', 'cs']] as const) {
    const titles = (JSON.parse(web(`i18n/locales/${site}/familyHelp.json`)) as {
      sections: Record<string, { title: string }>
    }).sections
    for (const { key } of HELP_CHAPTERS) {
      assert.equal(words(language).chapters[key]?.title, titles[key]?.title, `${language} ${key}`)
      assert.ok(words(language).chapters[key]?.line, `${language} ${key} says what it answers`)
    }
  }
})

test('a row opens the help page at its chapter, at the address of the person\'s language', () => {
  assert.equal(helpChapterUrl('chat', 'en-GB'), 'https://family.nessie.works/help#chat')
  assert.equal(helpChapterUrl('chat', 'de'), 'https://family.nessie.works/help#chat')
  const czech = (JSON.parse(web('i18n/locales/cs/routes.json')) as Record<string, string>).help
  assert.equal(helpChapterUrl('the-safe', 'cs'), `https://family.nessie.works/cs/${czech}#the-safe`)
})

test('a person is shown the chapters about what they can open', () => {
  const keys = (viewer: FamilyViewer) =>
    helpChapters(viewer, familyNavItems(viewer, (id) => id).map((item) => item.id)).map((chapter) => chapter.key)
  assert.deepEqual(keys({ parent: true, supervised: false }), HELP_CHAPTERS.map((chapter) => chapter.key))
  // Another grown-up: nothing about setting the family up, the Safe or the plan.
  assert.deepEqual(keys({ parent: false, supervised: false }),
    ['who', 'parents', 'helpers', 'home', 'chat', 'lists', 'calendar', 'notes', 'safety', 'me'])
  // A child reads what parents can see, and is not given the chapter written for the grown-ups.
  assert.deepEqual(keys({ parent: false, supervised: true }),
    ['who', 'parents', 'helpers', 'home', 'chat', 'lists', 'calendar', 'notes', 'me'])
})

test('Help is one root screen', () => {
  assert.equal(familyHelpSurfaces.length, 1)
  assert.equal(familyHelpSurfaces[0]!.pattern.test('/family/help'), true)
  assert.equal(familyHelpSurfaces[0]!.section, 'family-help')
})
