import assert from 'node:assert/strict'
import { ADMIN_URL } from '../navigation/lib/config.mjs'

const fixture = `${ADMIN_URL}/e2e/news-validation/index.html`
const news = '/api/v1/billing-platform/platform/announcements/news'
const articleId = '00000000-0000-4000-8000-000000000001'
const imageUrl = `/api/news/${articleId}/image`

export const checkEditedArticle = async (page) => {
  await page.goto(`${fixture}?mode=edit`)
  const editor = page.getByRole('dialog', { name: 'Edit article' })
  const title = editor.getByLabel('Header')
  await title.fill('   ')
  await title.blur()
  await editor.getByText('Required', { exact: true }).waitFor()
  assert.equal(await title.getAttribute('aria-invalid'), 'true')
  assert.ok(await editor.getByRole('switch').isDisabled())
  await editor.locator('textarea').fill('Held while header is blank')
  await editor.locator('textarea').blur()
  assert.equal(await page.evaluate(() => window.__newsFixture.writes()), 0)
  await title.fill('Corrected')
  await title.blur()
  await editor.getByText('Saved', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => window.__newsFixture.updates[0].input.body), 'Held while header is blank')
  assert.equal(await title.getAttribute('aria-invalid'), null)
  const file = editor.locator('input[type=file]')
  await file.setInputFiles({ name: 'too-large.png', mimeType: 'image/png', buffer: Buffer.alloc(5 * 1024 * 1024 + 1) })
  await editor.getByText('Choose an image smaller than 5 MB.').waitFor()
  assert.equal(await file.getAttribute('aria-invalid'), 'true')
  await editor.getByRole('button', { name: 'Remove too-large.png' }).click()
  assert.equal(await file.getAttribute('aria-invalid'), null)
  await editor.getByRole('button', { name: 'Delete', exact: true }).click()
  const confirm = page.getByRole('dialog', { name: 'Delete this article?' })
  await confirm.getByRole('button', { name: 'Delete article' }).click()
  await confirm.waitFor({ state: 'hidden' })
  await editor.getByText('Could not delete the article.').waitFor()
  assert.equal(await title.inputValue(), 'Corrected')
}

export const checkVisibility = async (page) => {
  for (const [mode, field] of [['strip', 'active'], ['edit', 'published']]) {
    await page.goto(`${fixture}?mode=${mode}&first=hold`)
    const toggle = page.getByRole('switch')
    await toggle.click()
    await page.waitForFunction(() => window.__newsFixture.writes() === 1)
    await toggle.click()
    assert.equal(await toggle.getAttribute('aria-checked'), 'false')
    await page.evaluate(() => window.__newsFixture.release())
    await page.getByText('Saved', { exact: true }).waitFor()
    assert.deepEqual(await page.evaluate((key) => window.__newsFixture.updates.map(({ input }) => input[key]), field),
      [true, false], 'the final visibility choice must reach the server')

    await page.goto(`${fixture}?mode=${mode}&first=refuse`)
    await toggle.click()
    const retry = page.getByRole('button', { name: 'Retry' })
    await retry.waitFor()
    assert.equal(await toggle.getAttribute('aria-checked'), 'false')
    await retry.click()
    await page.getByText('Saved', { exact: true }).waitFor()
    assert.equal(await toggle.getAttribute('aria-checked'), 'true')
  }
}

export const checkArticleRetry = async (page) => {
  for (const refused of ['upload', 'publish']) {
    await page.goto(refused === 'upload' ? fixture : `${fixture}?first=refuse`)
    let uploads = 0
    const upload = `**${news}/${articleId}/image`
    await page.route(upload, (route) => {
      uploads += 1
      return uploads === 1 && refused === 'upload'
        ? route.fulfill({ status: 503, body: 'Upload refused' })
        : route.fulfill({ json: { data: { imageUrl } } })
    })
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Header').fill('Picture update')
    await dialog.locator('input[type=file]').setInputFiles({
      name: 'fixture.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgo=', 'base64'),
    })
    await dialog.getByRole('switch').click()
    const create = dialog.getByRole('button', { name: 'Create article' })
    await create.click()
    await dialog.getByText('Could not save the article.').waitFor()
    await dialog.getByLabel('Header').fill('Updated before retry')
    await create.click()
    await dialog.waitFor({ state: 'hidden' })
    await page.unroute(upload)
    const { creates, updates } = await page.evaluate(() => ({
      creates: window.__newsFixture.creates, updates: window.__newsFixture.updates,
    }))
    assert.equal(creates.length, 1, 'retry must reuse the existing draft')
    assert.equal(creates[0].published, false)
    assert.equal(uploads, refused === 'upload' ? 2 : 1)
    assert.ok(updates.every(({ path }) => path === `${news}/${articleId}`))
    const final = updates.at(-1).input
    assert.equal(final.title, 'Updated before retry')
    assert.equal(final.published, true)
    assert.equal(final.imageUrl, imageUrl)
  }
}
