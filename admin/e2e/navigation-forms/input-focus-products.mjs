import { ADMIN_URL } from '../navigation/lib/config.mjs'

/** Real product forms over their existing isolated fixtures; never submit a live write. */
export const verifyProductInputs = async ({ page, check, width }) => {
  const forms = [
    { fixture: 'navigation-forms', surface: 'news&tab=news', opener: 'New article',
      fields: [['Header', 'Sample announcement'], ['Text', 'Sample announcement body']] },
    { fixture: 'navigation-forms', surface: 'pricing',
      fields: [['Provider', 'sample-provider'], ['Model pattern', 'sample-*'], ['Input $/M', '12.5']] },
    { fixture: 'navigation-forms', surface: 'custom-app', fields: [['App address', 'https://example.test/app']] },
    { fixture: 'navigation-forms', surface: 'backlog', opener: 'Add sprint', fields: [['Sprint name', 'Sample sprint']] },
    { fixture: 'form-validation-settings', surface: 'secrets', fields: [['Secret key', 'SAMPLE_KEY'], ['Value', 'sample-value']] },
    { fixture: 'form-validation-settings', surface: 'team-create', fields: [['Name', 'Sample team']] },
  ]
  for (const { fixture, surface, opener, fields } of forms) {
    await page.goto(`${ADMIN_URL}/e2e/${fixture}/index.html?surface=${surface}`)
    if (opener) await page.getByRole('button', { name: opener, exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.waitFor()
    for (const [label, value] of fields) {
      const field = dialog.getByLabel(label, { exact: false })
      await field.click()
      await page.keyboard.press('ControlOrMeta+A')
      await page.keyboard.type(value, { delay: 15 })
      check(await field.inputValue(), value, `${surface} ${label} keeps native keyboard input`)
      check(await field.evaluate((input) => input.ownerDocument.activeElement === input), true,
        `${surface} ${label} keeps focus`)
    }
    console.log(`PASS ${surface} product fields at ${width}px`)
  }
  await page.goto(`${ADMIN_URL}/e2e/site-agent-editors/index.html`)
  for (const label of ['Markdown description', 'Edit message Markdown', 'Channel draft']) {
    const field = page.getByRole('textbox', { name: label, exact: true })
    await field.click()
    await page.keyboard.press('ControlOrMeta+A')
    await page.keyboard.type('Sample editor text', { delay: 15 })
    check(await field.evaluate((input) => input.ownerDocument.activeElement === input), true, label + ' keeps focus')
    check((await field.innerText()).includes('Sample editor text'), true, label + ' keeps typed text')
  }
  console.log(`PASS ordinary page editors at ${width}px`)
}
