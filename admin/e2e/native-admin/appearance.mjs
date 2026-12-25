import assert from 'node:assert/strict'
import { createNativeThemeFixture } from '../navigation/native-theme-fixtures.mjs'
import { opensInSettings } from './settings.mjs'

export async function checkAppearance({ page, tap, form, visible, notice, base }) {
  const url = base + '/admin/personal/appearance'
  const { grants, previews, writes, file, respond } = await createNativeThemeFixture()
  await page.route('**/api/v1/identity/themes**', route => respond(route) ?? route.fallback())
  const portraits = []
  await page.route('**/api/v1/agents/agent-portraits/redraw', route => {
    if (route.request().method() !== 'GET') portraits.push(route.request().method())
    return route.fulfill({ json: { data: { free: 1, billed: 2, uploaded: 3 } } })
  })
  await page.goto(url)
  await visible('theme-daylight')
  assert.equal(await page.evaluate(() => window.probe.screen.items.some(i => i.id === 'upload')), false)
  grants.canManageOrganization = true
  await page.goto(url + '?tab=colours')
  await tap('upload')
  await notice('archive')
  await form('archive', { picked: true })
  const read = async () => (await page.waitForFunction(() =>
    window.probe.screen.sheet?.items.find(item => item.id === 'archive')?.selected)).jsonValue()
  await form('archive', { ...file, type: 'image/png', attempt: await read() })
  await notice('failure')
  assert.deepEqual(previews, [])
  await form('archive', { picked: true })
  const first = await read()
  await form('archive', { ...file, attempt: first })
  await notice('failure')
  assert.deepEqual(previews, [{ archive: file.data }])
  await form('archive', { picked: true })
  const retry = await read()
  assert.notEqual(first, retry)
  await form('archive', { ...file, attempt: retry })
  await notice('manifest')
  await notice('logos')
  const preview = await page.evaluate(async () => {
    const tile = window.probe.screen.sheet.items.find(item => item.id === 'logos')
    const image = new Image()
    image.src = 'data:image/png;base64,' + tile.value
    await image.decode()
    return [image.naturalWidth, image.naturalHeight, tile.label]
  })
  assert.deepEqual(preview, [160, 160, 'Škoda Dark'])
  assert.deepEqual(previews, [{ archive: file.data }, { archive: file.data }])
  assert.deepEqual(writes, [])
  await tap('make-default')
  await page.waitForFunction(() => window.probe.screen.sheet?.items.find(i => i.id === 'make-default')?.checked)
  await tap('submit')
  await page.waitForFunction(() => !window.probe.screen.sheet)
  assert.deepEqual(writes, [{ archive: file.data, scope: 'organization', makeDefault: true }])
  await tap('tabs', 'styles')
  await visible('text')
  await tap('tabs', 'sections')
  await page.waitForFunction(() => window.probe.screen.items?.some(item => item.id.startsWith('section-')))
  await tap('tabs', 'portraits')
  await visible('enchanted-desk')
  await visible('outdated')
  await tap('custom')
  await visible('description')
  assert.deepEqual(portraits, [])
  await opensInSettings({ page, base }, 'appearance?tab=styles')
}
