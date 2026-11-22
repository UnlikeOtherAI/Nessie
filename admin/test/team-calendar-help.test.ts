import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

/**
 * The Calendar's Help is its guide on nessie.works: the same words, in every
 * language the app speaks. A change to one without the other fails here.
 */

const LANGUAGES = [['en-GB', 'en-gb'], ['en-US', 'en-us'], ['cs', 'cs'], ['de', 'de'], ['fr', 'fr'], ['it', 'it'], ['es', 'es']]
const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))

test('the Calendar help says what the People guide\'s Calendar section says', () => {
  for (const [app, site] of LANGUAGES) {
    const help = read(`../src/i18n/locales/${app}/teamCalendar.json`).help
    const guide = read(`../../web/src/i18n/locales/${site}/peopleGuide.json`).sections.calendar
    assert.equal(help.steps.title, guide.title, app)
    assert.deepEqual([help.shows.body, help.sharing.body], guide.text, app)
    assert.deepEqual([help.steps.step1, help.steps.step2, help.steps.step3, help.steps.step4, help.steps.step5],
      guide.steps, app)
    assert.deepEqual([help.unknown.body, help.agents.body], guide.after, app)
    const kept = read(`../../web/src/i18n/locales/${site}/peopleGuide.json`).sections.nessieCalendars
    assert.equal(help.nessie.title, kept.title, app)
    assert.deepEqual([help.nessie.body1, help.nessie.body2], kept.text, app)
    assert.deepEqual([help.nessie.step1, help.nessie.step2, help.nessie.step3, help.nessie.step4], kept.steps, app)
    assert.deepEqual([help.nessie.after], kept.after, app)
  }
})

test('every control Help names in bold is a label the app shows, in each language', () => {
  const strings = (value: unknown, found: string[] = []): string[] => {
    if (typeof value === 'string') found.push(value)
    else if (value && typeof value === 'object') Object.values(value).forEach((inner) => strings(inner, found))
    return found
  }
  for (const [app] of LANGUAGES) {
    const { help, ...page } = read(`../src/i18n/locales/${app}/teamCalendar.json`)
    const shown = new Set([
      ...strings(page),
      ...strings(read(`../src/i18n/locales/${app}/settingsConnections.json`)),
      ...strings(read(`../src/i18n/locales/${app}/shell.json`)),
    ])
    const named = [...strings(help).join(' ').matchAll(/<strong>(.*?)<\/strong>/gu)].map((match) => match[1]!)
    assert.ok(named.length > 0)
    assert.deepEqual(named.filter((label) => !shown.has(label)), [], app)
  }
})
