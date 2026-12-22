import assert from 'node:assert/strict'
import { exampleCustomTheme } from '@nessie/schemas/custom-theme'

export async function checkAppearance({ page, tap, form, visible, notice, base }) {
  const url = base + '/admin/personal/appearance'
  const grants = { canManageTeam: false, canManageOrganization: false }
  const path = '**/api/v1/identity/themes'
  const writes = []
  const previews = []
  const reply = (route, data) => route.fulfill({ json: { data } })
  await page.route(path, route => {
    if (route.request().method() === 'POST') {
      writes.push(route.request().postDataJSON())
      return reply(route, {})
    }
    return reply(route, { themes: [], organizationDefault: null, teamDefault: null, effectiveDefault: 'daylight', ...grants })
  })
  await page.route(path + '/preview', route => {
    previews.push(route.request().postDataJSON())
    return reply(route, { manifest: exampleCustomTheme() })
  })
  const portraits = []
  await page.route('**/api/v1/agents/agent-portraits/redraw', route => {
    if (route.request().method() !== 'GET') portraits.push(route.request().method())
    return reply(route, { free: 1, billed: 2, uploaded: 3 })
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
  const file = { name: 'example.zip', data: 'YWJj', size: 3 }
  await form('archive', { ...file, type: 'image/png', attempt: await read() })
  await notice('failure')
  assert.deepEqual(previews, [])
  await form('archive', { picked: true })
  await form('archive', { ...file, type: 'application/zip', attempt: await read() })
  await notice('manifest')
  assert.deepEqual(previews, [{ archive: 'YWJj' }])
  assert.deepEqual(writes, [])
  await tap('make-default')
  await page.waitForFunction(() => window.probe.screen.sheet?.items.find(i => i.id === 'make-default')?.checked)
  await tap('submit')
  await page.waitForFunction(() => !window.probe.screen.sheet)
  assert.deepEqual(writes, [{ archive: 'YWJj', scope: 'organization', makeDefault: true }])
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
}
