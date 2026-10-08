import assert from 'node:assert/strict'
import { join } from 'node:path'

export const verifyApplicationRecovery = async ({ page, origin, artifacts, control }) => {
  for (const width of [390, 1280]) {
    await control({ reset: true, scenario: 'submission' })
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    await page.goto(origin + '/admin/phone-numbers/applications/b4360372-a950-4de6-8d08-f0e2763777d6?step=review')
    await page.getByRole('heading', { name: 'Submitting your application', exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Submit sample application', exact: true }).count(), 0)
    assert.equal(await page.getByRole('button', { name: 'Continue', exact: true }).count(), 0)
    await page.screenshot({ path: join(artifacts, 'submission-uncertain-' + width + '.png'), fullPage: true })
    await page.getByRole('button', { name: 'Check status', exact: true }).click()
    await page.getByRole('button', { name: 'Continue', exact: true }).waitFor()
    await page.reload()
    await page.getByRole('heading', { name: 'Submitting your application', exact: true }).waitFor()
    assert.equal(await page.getByLabel('Application contact email', { exact: false }).count(), 0)
    await page.screenshot({ path: join(artifacts, 'submission-resume-' + width + '.png'), fullPage: true })
    await page.getByRole('button', { name: 'Continue', exact: true }).click()
    await page.getByRole('heading', { name: 'Application submitted', exact: true }).waitFor()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    const { calls } = await control({})
    assert.equal(calls.filter((call) => call.path.endsWith('/submit')).length, 0)
    assert.equal(calls.filter((call) => call.path.endsWith('/resume')).length, 1)
  }
}
