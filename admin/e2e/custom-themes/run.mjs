import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import AdmZip from 'adm-zip'
import { verifyBrandedThemes } from './brands.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { call } from '../navigation/lib/seed.mjs'
import { readBootstrapToken, startApi, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const out = resolve(REPO_ROOT, 'e2e/screenshots/custom-themes')
const name = 'North Atlantic Design Team Theme With A Long Name'
const api = await startApi({ reuseExisting: false })
console.log('Custom themes API ready.')
const admin = await startAdmin({ reuseExisting: false })
console.log('Custom themes admin ready.')
const browser = await launchBrowser()
console.log('Custom themes browser ready.')
let context
let page
try {
  const bootstrapToken = readBootstrapToken(api)
  const token = bootstrapToken ? (await call('/api/auth/bootstrap', { method: 'POST', body: {
    bootstrapToken, displayName: 'Theme evaluation', email: 'theme-eval@example.test', password: 'themes-evaluation-password',
  } })).token : (await call('/api/auth/dev-login')).token
  const previous = await call('/api/themes', { token })
  for (const theme of previous.themes) if (theme.manifest.name === name) await call(`/api/themes/${theme.id}?scope=${theme.scope}`, { method: 'DELETE', token })
  await call('/api/themes/default', { method:'PUT', token, body:{scope:'team',value:null} })
  await call('/api/auth/me/preferences', { method:'PATCH', token, body:{theme:'team-default',focusModeEnabled:false} })
  context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
  await context.addInitScript((token) => localStorage.setItem('nessie.admin.token', token), token)
  page = await context.newPage()
  page.setDefaultTimeout(30_000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => { if (message.type() === 'error') console.error(message.text()) })
  await mkdir(out, { recursive: true })
  await page.goto(`${ADMIN_URL}/settings/appearance`)
  console.log('Appearance loaded.')
  await page.getByRole('button', { name: 'Upload Custom Theme', exact: true }).waitFor()
  await page.screenshot({ path: resolve(out, '01-grid.png') })
  await page.getByRole('button', { name: 'Upload Custom Theme', exact: true }).click()
  await page.getByLabel('ZIP file').setInputFiles({ name: 'broken.zip', mimeType: 'application/zip', buffer: Buffer.from('broken') })
  await page.getByRole('alert').waitFor()
  assert.equal(await page.getByRole('button', { name: 'Upload', exact: true }).isDisabled(), true)
  const downloading = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download example', exact: true }).click()
  const download = await downloading
  const examplePath = resolve(out, 'example.zip')
  await download.saveAs(examplePath)
  const manifest = JSON.parse(new AdmZip(examplePath).readAsText('theme.json')); manifest.name = name
  manifest.radii = { sm: 3, md: 8, lg: 12, xl: 16, panel: 24 }
  const zip = new AdmZip(); zip.addFile('theme.json', Buffer.from(JSON.stringify(manifest)))
  await page.getByLabel('ZIP file').setInputFiles({ name: 'theme.zip', mimeType: 'application/zip', buffer: zip.toBuffer() })
  await page.getByText(name, { exact: true }).waitFor()
  await page.getByLabel('Make default', { exact: true }).check()
  await page.screenshot({ path: resolve(out, '02-upload.png') })
  await page.getByRole('button', { name: 'Upload', exact: true }).click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await page.screenshot({path:resolve(out,'03-after-upload.png')})
  await page.getByRole('radio', { name, exact: true }).waitFor({ state: 'attached' })
  await page.waitForFunction(() => document.documentElement.dataset.theme?.startsWith('custom:'))
  const applied = await page.evaluate(() => document.documentElement.dataset.theme)
  await page.getByRole('group', { name: 'Admin theme', exact: true }).getByText('Forest', { exact: true }).click()
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'forest')
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--radius-md').trim()), '10px')
  const defaultSaved = page.waitForResponse((response) => response.url().endsWith('/api/themes/default') && response.request().method() === 'PUT')
  await page.getByRole('combobox', { name: 'Theme', exact: true }).selectOption('daylight')
  assert.equal((await defaultSaved).status(), 200)
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'forest')
  await page.locator('fieldset label').filter({ has: page.getByText(name, { exact: true }) }).click()
  await page.waitForFunction((id) => document.documentElement.dataset.theme === id, applied)
  await page.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() === 'rgb(37, 99, 235)')
  const css = await page.evaluate(() => { const s = getComputedStyle(document.documentElement); return {
    accent: s.getPropertyValue('--accent').trim(), radius: s.getPropertyValue('--radius-md').trim(),
  } })
  assert.equal(css.accent, 'rgb(37, 99, 235)')
  assert.equal(css.radius, '8px')
  await page.reload()
  await page.getByRole('radio', { name, exact: true }).waitFor({ state: 'attached' })
  await page.waitForFunction((id) => document.documentElement.dataset.theme === id, applied)
  await page.screenshot({ path: resolve(out, '03-selected.png') })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--duration-base').trim()), '0ms')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: `Delete ${name}`, exact: true }).scrollIntoViewIfNeeded()
  await page.screenshot({ path: resolve(out, '04-phone.png') })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  const mobileUpload = page.getByRole('button', { name: 'Upload Custom Theme', exact: true })
  if (await mobileUpload.isVisible()) await mobileUpload.click()
  else { await page.getByRole('button', { name: 'More', exact: true }).click(); await page.getByText('Upload Custom Theme', { exact: true }).click() }
  await page.getByRole('dialog').waitFor()
  await page.screenshot({ path: resolve(out, '04-phone-upload.png') })
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.getByRole('button', { name: 'Upload Custom Theme', exact: true }).click()
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: `Delete ${name}`, exact: true }).click()
  await page.screenshot({ path: resolve(out, '05-delete.png') })
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await page.getByRole('radio', { name, exact: true }).waitFor({ state: 'hidden' })
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'daylight')
  await page.getByText('Use team default', { exact: true }).click()
  await page.screenshot({ path: resolve(out, '06-deleted.png') })
  await verifyBrandedThemes({ page, api, token, out })
  assert.deepEqual(errors, [])
  console.log('Custom themes: upload validation, default, selection, reload, reduced motion, phone, dismissal and deletion passed.')
} catch (error) {
  if (page) await page.screenshot({path:resolve(out,'failure.png')})
  throw error
} finally {
  await context?.close(); await browser.close(); await stopProcess(admin); await stopProcess(api)
}
