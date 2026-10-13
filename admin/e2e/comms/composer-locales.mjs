// The reply card's bottom line in every locale (docs/standards/design-system.md
// → "One composer"). Send here is a word as wide as its label in the reader's
// language and the mode — "Notiz hinzufügen" against "Send" — and a textarea
// paints its placeholder through its own padding. So at 320, 390 and 1280 px,
// in Reply and Internal note, at rest and open, the hint ends in an ellipsis
// clear of Send and the toolbar keeps clear of it too.
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const LOCALES = ['cs', 'de', 'en-GB', 'en-US', 'es', 'fr', 'it']
const SIZES = [
  { name: '320', width: 320, height: 700 },
  { name: '390', width: 390, height: 844 },
  { name: '1280', width: 1280, height: 900 },
]
// The clearance keeps a 12px gap; less than this means text reached Send.
const MIN_GAP = 8
const SHOT_LOCALE = 'de'

const localesRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'i18n', 'locales')
const assert = (value, message) => { if (!value) throw new Error(message) }

const labels = (locale) => {
  const comms = JSON.parse(readFileSync(join(localesRoot, locale, 'comms.json'), 'utf8'))
  return { send: comms.composer.sendAsIs, addNote: comms.reader.addNote, note: comms.reader.internalNote }
}

/** Where the bottom line's text can end, against where Send starts. */
const readBottomLine = (page) => page.evaluate(() => {
  const form = document.querySelector('.admin-compose')
  const editor = form.querySelector('.comms-compose-editor')
  const bar = form.querySelector('.admin-compose-bar')
  const send = form.querySelector('.comms-compose-send')
  const end = (element) => element.getBoundingClientRect().right - parseFloat(getComputedStyle(element).paddingRight)
  const sendBox = send.getBoundingClientRect()
  return {
    expanded: form.dataset.expanded === 'true',
    label: send.textContent.trim(),
    labelFits: send.scrollWidth <= send.clientWidth,
    sendLeft: sendBox.left,
    // At rest the editor is the line beside Send; open, the toolbar is.
    editorBeside: editor.getBoundingClientRect().bottom > sendBox.top,
    editorEnd: end(editor),
    barEnd: bar.getBoundingClientRect().height > 0
      && bar.getBoundingClientRect().bottom > sendBox.top ? end(bar) : null,
    ellipsis: getComputedStyle(editor, '::placeholder').textOverflow === 'ellipsis',
  }
})

/** The frame carries the Send width it measured, and the state asked for. */
const settle = (page, expanded) => page.waitForFunction((open) => {
  const form = document.querySelector('.admin-compose')
  const slot = form?.querySelector('.admin-compose-send-slot')
  const bar = form?.querySelector('.admin-compose-bar')
  const measured = parseFloat(form?.style.getPropertyValue('--compose-send-width') ?? '')
  return Boolean(slot && bar) && form.dataset.expanded === String(open)
    && Math.abs(measured - slot.getBoundingClientRect().width) < 0.5
    && (open ? bar.getBoundingClientRect().height >= 40 : bar.getBoundingClientRect().height === 0)
}, expanded)

const check = (line, step, label) => {
  assert(line.label === label, `${step}: Send reads "${line.label}", not "${label}"`)
  assert(line.labelFits, `${step}: "${line.label}" does not fit its button`)
  if (line.editorBeside) {
    assert(line.sendLeft - line.editorEnd >= MIN_GAP,
      `${step}: the hint runs under "${line.label}": ${JSON.stringify(line)}`)
    // Chromium takes the placeholder's ellipsis from the textarea, WebKit from ::placeholder.
    assert(line.ellipsis, `${step}: the hint is cut without an ellipsis`)
  }
  if (line.barEnd !== null) {
    assert(line.sendLeft - line.barEnd >= MIN_GAP,
      `${step}: the toolbar runs under "${line.label}": ${JSON.stringify(line)}`)
  }
}

export const walkComposerLocales = async ({ adminUrl, browser, createCommsFixtures, createPage, shots }) => {
  for (const size of SIZES) {
    for (const locale of LOCALES) {
      const words = labels(locale)
      const fixture = createCommsFixtures()
      const { context, page } = await createPage(browser, fixture, size.width, size.height)
      await context.addInitScript((language) => localStorage.setItem('nessie.language', language), locale)
      const errors = []
      page.on('pageerror', (error) => errors.push(String(error)))
      await page.goto(`${adminUrl}/comms/conversations/${fixture.ids.conversation}`, { waitUntil: 'domcontentloaded' })
      await page.locator('.comms-compose-editor').waitFor()
      await page.evaluate(() => document.fonts.ready.then(() => true))
      const step = (state) => `${size.name}px ${locale} ${state}`
      const record = async (state, label) => {
        check(await readBottomLine(page), step(state), label)
        if (locale === SHOT_LOCALE) {
          await page.locator('.admin-compose').screenshot({ path: join(shots, `composer-${locale}-${size.name}-${state}.png`) })
        }
      }
      await settle(page, false)
      await record('reply-rest', words.send)
      await page.locator('.comms-compose-editor').click()
      await settle(page, true)
      await record('reply-open', words.send)
      await page.getByRole('tab', { name: words.note }).click()
      await settle(page, true)
      await record('note-open', words.addNote)
      await page.evaluate(() => document.activeElement?.blur())
      await settle(page, false)
      await record('note-rest', words.addNote)
      assert(errors.length === 0, `${step('composer')} browser errors: ${errors.join('\n')}`)
      await context.close()
    }
  }
}
