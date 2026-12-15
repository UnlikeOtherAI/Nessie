import assert from 'node:assert/strict'
import { join } from 'node:path'
import { waitForStackSettled } from '../navigation/lib/freeze.mjs'

const id = 'b4360372-a950-4de6-8d08-f0e2763777d6'
const path = '/admin/phone-numbers/applications/' + id + '?step=requirements'
const deferred = () => {
  let resolve
  const promise = new Promise((done, reject) => {
    const timer = setTimeout(() => reject(new Error('Metadata recovery barrier timed out')), 30000)
    timer.unref()
    resolve = () => { clearTimeout(timer); done() }
  })
  return { promise, resolve }
}
const reopen = async (page) => {
  await page.getByRole('button', { name: 'Applications', exact: true }).first().click()
  await page.getByLabel(/^Legal business name/).waitFor({ state: 'detached' })
  await page.getByRole('row').filter({ hasText: 'Czechia' }).filter({ hasText: 'UnlikeOtherAI Ltd' })
    .getByRole('button', { name: 'Application', exact: true }).click()
  await page.waitForURL((url) => url.pathname.endsWith(id))
  await waitForStackSettled(page)
}
const localDraft = (page, surface) => page.evaluate(({ id, surface }) => Object.entries(localStorage)
  .filter(([key]) => key.endsWith(':' + surface + ':' + id + (surface === 'sms-document' ? ':name_of_auth_rep_info' : '')))
  .map(([, value]) => JSON.parse(value))[0], { id, surface })

export const verifyMetadataRecovery = async ({ page, origin, artifacts, control }) => {
  for (const width of [390, 1280]) for (const close of [false, true]) {
    for (const kind of ['document', 'address']) {
      // These cases intentionally retain unsent edits; isolate their synthetic draft buffers.
      await page.goto(origin + '/admin/phone-numbers')
      await page.evaluate((id) => Object.keys(localStorage).filter((key) => key.includes(id))
        .forEach((key) => localStorage.removeItem(key)), id)
      await control({ reset: true, scenario: 'legal' })
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
      await page.goto(origin + path)
      const document = kind === 'document'
      const group = page.getByRole('group', { name: document ? 'Government-issued ID or Passport' : 'Business registration document', exact: true })
      const open = async () => {
        await group.waitFor()
        const replace = group.getByRole('button', { name: 'Replace', exact: true })
        if (await replace.count()) await replace.click()
        if (!document) {
          if (await localDraft(page, 'sms-address')) await group.getByLabel(/^Street address/).waitFor()
          else if (!await group.getByLabel(/^Street address/).count()) {
            await group.getByRole('button', { name: 'Add a business address', exact: true }).click()
          }
        }
      }
      await open()
      const field = () => page.getByLabel(document ? /^Document number/ : /^Street address/)
      const save = () => group.getByRole('button', { name: document ? 'Save' : 'Save address', exact: true })
      console.log('Metadata recovery', width, close, kind)
      await page.screenshot({ path: join(artifacts, 'metadata-current.png'), fullPage: true })
      if (!document) await page.getByLabel(/^Region \/ state/).fill('London')
      await field().fill('Earlier metadata')
      const started = deferred(), release = deferred(), completed = deferred()
      const endpoint = '**/api/v1/comms/sms-administration/applications/' + id + (document ? '/documents' : '/addresses')
      await page.route(endpoint, async (route) => {
        const response = await route.fetch()
        assert.equal(response.status(), 200)
        started.resolve()
        await release.promise
        await route.fulfill({ response })
        completed.resolve()
      }, { times: 1 })
      await save().click()
      await started.promise
      if (close) { await reopen(page); await open() }
      await field().fill('Newer metadata')
      release.resolve()
      await completed.promise
      if (!close) await save().waitFor({ state: 'visible' })
      // Observe the mutation's completed UI before reloading, including its success callback.
      await save().evaluate((button) => new Promise((resolve) => {
        const check = () => button.disabled ? requestAnimationFrame(check) : resolve()
        check()
      }))
      assert.equal(await field().inputValue(), 'Newer metadata')
      const draft = await localDraft(page, document ? 'sms-document' : 'sms-address')
      assert.equal(document ? draft.attributes.document_number : draft.fields.street, 'Newer metadata')
      await page.reload()
      await open()
      assert.equal(await field().inputValue(), 'Newer metadata', 'Newer metadata survives reload')
      if (!document) {
        if (close) {
          // Replay the unresolved accepted request with its original fields/key, then retire it.
          await save().click()
          await page.waitForFunction((id) => Object.entries(localStorage).some(([key, value]) =>
            key.endsWith(':sms-address:' + id) && JSON.parse(value).held === false), id)
          assert.equal(await field().inputValue(), 'Newer metadata')
        }
        await save().click()
        await field().waitFor({ state: 'detached' })
        const directory = (await (await page.request.get(origin + '/api/v1/comms/sms-administration/directory')).json()).data
        const addresses = directory.businesses.flatMap((business) => business.addresses)
        for (const street of ['Earlier metadata', 'Newer metadata']) {
          assert.equal(addresses.filter((address) => address.street === street).length, 1,
            'Each accepted address is created exactly once')
        }
      }
      if (!document && !close) {
        await open()
        await page.getByLabel(/^Region \/ state/).fill('London')
        for (const code of ['ADDRESS_UNCERTAIN', 'ADDRESS_REFUSED', 'VALIDATION_ERROR']) {
          await field().fill('Correctable address')
          const before = await localDraft(page, 'sms-address')
          await page.route(endpoint, (route) => route.fulfill({ status: 400, contentType: 'application/json',
            body: JSON.stringify({ error: { code, message: 'Synthetic address refusal' } }) }), { times: 1 })
          await save().click()
          // The refusal is said in Nessie's words with the server's code, never the server's own text.
          await page.getByRole('alert').getByText('Code: ' + code, { exact: true }).waitFor()
          assert.equal(await page.getByText('Synthetic address refusal', { exact: true }).count(), 0)
          await page.waitForFunction(({ id, held }) => Object.entries(localStorage).some(([key, value]) =>
            key.endsWith(':sms-address:' + id) && JSON.parse(value).held === held),
          { id, held: code === 'ADDRESS_UNCERTAIN' })
          const after = await localDraft(page, 'sms-address')
          assert.equal(after.fields.street, 'Correctable address')
          assert.equal(after.idempotencyKey === before.idempotencyKey, code === 'ADDRESS_UNCERTAIN',
            'Only a conclusive refusal retires the held request key')
        }
      }
      await page.screenshot({ path: join(artifacts, `metadata-${kind}-${close ? 'reopen' : 'pending'}-${width}.png`), fullPage: true })
    }
  }
  await page.goto(origin + '/admin/phone-numbers')
  await page.evaluate((id) => Object.keys(localStorage).filter((key) => key.includes(id))
    .forEach((key) => localStorage.removeItem(key)), id)
  await control({ reset: true })
  const purchaseId = '9e90726b-163e-4bd9-869f-c986ae966e5e'
  await page.goto(origin + '/admin/phone-numbers/new?country=GB&application=' + purchaseId + '&step=chooseNumber')
  const dialog = page.getByRole('dialog', { name: 'Add number', exact: true })
  await dialog.getByRole('checkbox', { name: '+44 7700 900789', exact: true }).waitFor({ state: 'attached' })
  const started = deferred(), release = deferred()
  await page.route('**/api/v1/comms/sms-administration/applications/' + purchaseId + '/purchase', async (route) => {
    started.resolve(); await release.promise
    await route.fulfill({ response: await route.fetch() })
  }, { times: 1 })
  await dialog.getByLabel('Name for +44 7700 900789 (optional)', { exact: true }).fill('Submitted number name')
  await dialog.getByRole('button', { name: 'Add 1 number · €5.50/month', exact: true }).click()
  await started.promise
  await dialog.getByLabel('Name for +44 7700 900789 (optional)', { exact: true }).fill('Newer unsent number name')
  release.resolve()
  await page.waitForURL((url) => !url.pathname.endsWith('/new'))
  const purchase = await page.evaluate((id) => Object.entries(localStorage)
    .filter(([key]) => key.endsWith(':sms-purchase:' + id)).map(([, value]) => JSON.parse(value))[0], purchaseId)
  assert.equal(purchase.names['+44 7700 900789'], 'Newer unsent number name')
  assert.equal(purchase.attempts['+44 7700 900789'], undefined,
    'Accepted purchase retires its key without discarding newer fields')
}
