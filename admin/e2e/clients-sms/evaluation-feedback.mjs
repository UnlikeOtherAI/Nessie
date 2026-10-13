import assert from 'node:assert/strict'
import { join } from 'node:path'

export const verifyEvaluationFeedback = async ({ page, origin, artifacts, control }) => {
  const id = 'b4360372-a950-4de6-8d08-f0e2763777d6'
  const read = async () => (await (await page.request.get(origin + '/api/sms/directory')).json()).data
    .applications.find((row) => row.id === id)
  for (const width of [390, 1280]) {
    await control({ reset: true, scenario: 'evaluation-feedback' })
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    await page.goto(origin + '/admin/phone-numbers/applications/' + id + '?step=requirements')
    const message = 'Add the identity document. The document first name must match the business information.'
      + ' The document last name must match the business information.'
    await page.getByText(message, { exact: true }).waitFor()
    for (const [label, value] of [['Representative’s first name', 'Alex'], ['Representative’s last name', 'Example']]) {
      const field = page.getByLabel(label, { exact: false })
      assert.equal(await field.inputValue(), value)
      assert.notEqual(await field.getAttribute('aria-invalid'), 'true', 'Document feedback never marks saved names invalid')
    }
    assert.deepEqual((await read()).issues.map((row) => row.key), ['name_of_auth_rep_info'])
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.screenshot({ path: join(artifacts, 'evaluation-feedback-' + width + '.png'), fullPage: true })
    await page.reload()
    await page.getByText(message, { exact: true }).waitFor()
    await page.getByLabel('Representative’s first name', { exact: false }).fill('New representative')
    await page.getByText(message, { exact: true }).waitFor({ state: 'hidden' })
    assert.deepEqual((await read()).issues, [])
    await page.reload()
    await page.getByLabel('Representative’s first name', { exact: false }).waitFor()
    assert.equal(await page.getByLabel('Representative’s first name', { exact: false }).inputValue(), 'New representative')
    assert.equal(await page.getByText(message, { exact: true }).count(), 0, 'Old evaluation stays retired after reload')
    const { calls } = await control({})
    assert.equal(calls.filter((call) => call.path.endsWith('/submit')).length, 0)
  }
}
