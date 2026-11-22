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
  }
})
