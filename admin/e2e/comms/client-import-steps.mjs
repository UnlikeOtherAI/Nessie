import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** What the Add contacts walks share: the app's own words, and the steps every walk begins with. */
const localesRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'i18n', 'locales')
export const words = (locale = 'en-GB') => {
  const read = (name) => JSON.parse(readFileSync(join(localesRoot, locale, `${name}.json`), 'utf8'))
  const crm = read('commsCrm')
  return { add: crm.add, lists: crm.lists, imp: crm.import, create: crm.create, menu: read('comms').menu }
}
export const assert = (value, message) => { if (!value) throw new Error(message) }
export const fill = (text, values = {}) => text.replace(/{{(\w+)}}/g, (_, key) => values[key] ?? '')
/** A sentence with a link in it, as the person reads it, and the link's own words. */
export const plain = (text) => text.replace(/<\/?\w+>/g, '')
export const tagged = (text, tag) => text.match(new RegExp(`<${tag}>(.*?)</${tag}>`))[1]
/** The select saying what one source column holds, by its place in the file. */
export const holds = (dialog, copy, index) =>
  dialog.getByRole('table', { name: copy.imp.columnsTable }).getByRole('combobox').nth(index)
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
export const field = (scope, label) => scope.getByLabel(new RegExp(`^${escape(label)}\\s*\\*?$`))
export const executes = (fixture) => fixture.importCalls.filter((call) => call.pathname.endsWith('/execute-next-page'))
export const called = (fixture, suffix, method = 'POST') =>
  fixture.importCalls.filter((call) => call.pathname.endsWith(suffix) && call.method === method)
export const shot = (page, shots, name) => page.screenshot({ path: join(shots, `add-contacts-${name}.png`), fullPage: true })
export const importedFile = { name: 'clients.txt', mimeType: 'text/plain',
  buffer: Buffer.from('Name\tEmail\tName\t\tInternal\nRobin\trobin@example.com\tDuplicate\tCzech\tliteral\n') }

export const openAdd = async (page, adminUrl, copy = words()) => {
  await page.goto(`${adminUrl}/comms/customers`, { waitUntil: 'domcontentloaded' })
  // The header's Add contacts, first on the page; an empty People offers it again in its empty state.
  await page.getByRole('main').getByRole('button', { name: copy.add.title, exact: true }).first().click()
  const dialog = page.getByRole('dialog', { name: copy.add.title, exact: true })
  await dialog.getByRole('tab', { name: copy.add.ways.hand, exact: true }).waitFor()
  return dialog
}
/** From the open dialog to the people a file holds, when its columns read unaided. */
export const readFile = async (dialog, copy = words()) => {
  await dialog.getByRole('tab', { name: copy.add.ways.import, exact: true }).click()
  await dialog.locator('input[type=file]').setInputFiles(importedFile)
  await dialog.getByRole('button', { name: copy.add.continue, exact: true }).click()
}
export const reviewTitle = (copy, shown, source) => fill(copy.add.review.title_other, { shown: String(shown), source })
