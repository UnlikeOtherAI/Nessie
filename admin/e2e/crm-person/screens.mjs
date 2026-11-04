/** Changed doorways only: removed setup pages, Fields, lifecycle and repair wording. */
export const captureDoorways = async ({ page, fixture, adminUrl, before, take }) => {
  await page.goto(`${adminUrl}/comms/accounts`)
  await page.getByRole('heading', { name: 'Channels', exact: true }).waitFor()
  if (before) await page.getByRole('link', { name: 'Customer records', exact: true }).last().waitFor()
  else if (await page.getByRole('link', { name: 'Customer records', exact: true }).count())
    throw new Error('Retired storage settings remain in Admin navigation')
  await take('admin-clients')
  await page.goto(`${adminUrl}/comms/fields/contacts?team=${fixture.ids.team}&object=obj-person`)
  await page.getByRole('link', { name: 'Record types', exact: true }).waitFor()
  await take('fields')
  await page.goto(`${adminUrl}/comms/dashboard`)
  await page.getByRole('heading', { name: 'Lifecycle', exact: true }).waitFor()
  await take('dashboard')
  await page.goto(`${adminUrl}/comms/profile-model/deepcrm/${fixture.ids.team}`)
  if (before) await page.getByRole('heading', { name: 'Client profile setup', exact: true }).waitFor()
  else await page.waitForURL('**/comms/customers')
  await take('profile-setup')
  await page.goto(`${adminUrl}/comms/crm-settings`)
  if (before) await page.getByRole('heading', { name: 'Customer records', exact: true }).waitFor()
  else {
    await page.waitForURL('**/admin/apps/deep-crm')
    await page.getByRole('heading', { name: 'DeepCRM', level: 1, exact: true }).waitFor()
  }
  await page.getByRole('heading', { level: 1 }).last().waitFor()
  await take('storage-settings')
  for (const scenario of ['app', 'access']) {
    await page.goto(`${adminUrl}/e2e/deepcrm-tools/index.html?scenario=${scenario}&viewer=owner&state=not_selected&teams=0`)
    await page.locator('[data-ready="true"]').waitFor()
    await take(`connection-${scenario}`)
  }
}
