import { selectNumberCountry } from './select-country.mjs'
import assert from 'node:assert/strict'

const czechBusiness = '51116d69-9e0e-4605-8f3d-8f2cdd417736'
const britishBusiness = '5cc81f55-3405-45e7-8685-112fe460ffff'
const inventoryRoute = /\/api\/v1\/comms\/sms-administration\/applications\/[^/]+\/inventory(?:\?|$)/

export const verifyCapabilityPurchases = async ({ page, origin, control }) => {
  await control({ reset: true, scenario: 'capabilities' })
  await page.setViewportSize({ width: 1280, height: 900 })
  const dialog = page.getByRole('dialog', { name: 'Add number', exact: true })
  const button = (name) => dialog.getByRole('button', { name, exact: true })
  const label = (name) => dialog.getByLabel(name, { exact: true })
  const choose = async (country, business = czechBusiness) => {
    await page.goto(origin + '/admin/phone-numbers')
    await page.getByRole('button', { name: 'Add number', exact: true }).click()
    await selectNumberCountry(page, country, { showAll: country === 'US' })
    await label('Legal business').selectOption(business)
  }
  const directory = async () => (await (await page.request.get(origin + '/api/v1/comms/sms-administration/directory')).json()).data
  const purchases = async () => (await control({})).calls.filter((row) => row.path.endsWith('/purchase'))
  const type = label('Number type')
  const use = (name) => dialog.getByRole('radio', { name, exact: true })
  const messages = (text) => dialog.getByText(text, { exact: true })
  const next = button('Next')
  const loadInventory = async () => {
    const [response] = await Promise.all([
      page.waitForResponse((result) => inventoryRoute.test(result.url())), next.click(),
    ])
    assert.equal(response.status(), 200)
    return response
  }

  await choose('US')
  await messages('No matching numbers are available right now.').waitFor()
  assert.ok(await next.isDisabled())
  await selectNumberCountry(page, 'FR', { showAll: true })
  await messages('Some number types could not be verified.').waitFor()
  assert.ok(await next.isDisabled())

  await selectNumberCountry(page, 'DE', { showAll: true })
  await messages('A business address in Germany is required.').waitFor()
  await dialog.locator('summary').filter({ hasText: 'Requirements' }).click()
  await dialog.getByText('Commercial-register excerpt, trade licence or tax notification.', { exact: false }).waitFor()
  await next.click()
  await dialog.getByLabel(/^Legal business name/).waitFor()
  assert.equal(await dialog.getByLabel(/^Legal business name/).inputValue(), 'UnlikeOtherAI s.r.o.')
  const german = (await directory()).applications.filter((row) => row.country === 'DE')
  assert.deepEqual(german.map((row) => [row.businessId, row.numberType, row.status]), [[czechBusiness, 'mobile', 'draft']])

  await choose('GB')
  await messages('Application needed').waitFor()
  await messages('The address rule accepts your business address in Czechia.').waitFor()
  await label('Legal business').selectOption(britishBusiness)
  await messages('Approved').waitFor()
  await label('Legal business').selectOption(czechBusiness)
  await next.click()
  await dialog.getByLabel(/^Legal business name/).waitFor()
  const british = (await directory()).applications.filter((row) => row.country === 'GB' && row.businessId === czechBusiness)
  assert.equal(british.length, 1)
  assert.equal(british[0].status, 'draft')
  await control({ applicationId: british[0].id, status: 'approved' })

  // This company's mobile approval cannot be spent on a toll-free number, even when the other company is approved.
  await control({ applicationId: 'b4360372-a950-4de6-8d08-f0e2763777d6', status: 'approved' })
  await choose('CZ', britishBusiness)
  await next.click()
  await dialog.getByRole('checkbox', { name: '+420 730 000 789', exact: true }).waitFor()
  await use('Calls only').click()
  await type.selectOption('toll-free')
  await messages('+420 800 000 789').waitFor()
  await messages('Application needed').waitFor()
  assert.equal(await dialog.getByRole('button', { name: /^Add \d+ numbers? ·/ }).count(), 0)
  await next.click()
  await dialog.getByLabel(/^Legal business name/).waitFor()
  const voiceDrafts = (await directory()).applications.filter((row) =>
    row.businessId === britishBusiness && row.country === 'CZ' && row.numberType === 'toll-free')
  assert.equal(voiceDrafts.length, 1)
  const [voiceDraft] = voiceDrafts
  assert.equal(voiceDraft.status, 'draft')
  assert.deepEqual(voiceDraft.requirements.map(({ key, required }) => [key, required]),
    ['business_name', 'business_id', 'first_name', 'last_name'].map((key) => [key, true]))
  assert.equal(await dialog.locator('input[type=file]').count(), 0)
  const lastName = dialog.getByLabel(/^Representative’s last name/)
  await lastName.fill('')
  const save = () => page.waitForResponse((response) => response.url().endsWith('/' + voiceDraft.id + '/save'))
  const [incomplete] = await Promise.all([save(), next.click()])
  assert.equal(incomplete.status(), 400)
  assert.ok(await lastName.isVisible())
  await lastName.fill('Example')
  const [saved] = await Promise.all([save(), next.click()])
  assert.equal(saved.status(), 200)
  assert.deepEqual(saved.request().postDataJSON().documentIds, [])
  const contact = dialog.getByLabel(/^Application contact email/)
  await contact.fill('approvals@example.com')
  await dialog.getByRole('button', { name: /^Submit (?:sample )?application$/ }).click()
  await dialog.getByText('The provider review is pending.', { exact: false }).waitFor()
  const submitted = (await directory()).applications.find((row) => row.id === voiceDraft.id)
  assert.deepEqual(submitted.fields, { business_name: 'UnlikeOtherAI Ltd', business_id: 'DEMO-UK-001',
    first_name: 'Alex', last_name: 'Example' })
  assert.deepEqual(submitted.documentIds, [])
  assert.equal(submitted.status, 'pending')
  assert.equal(submitted.contactEmail, 'approvals@example.com')
  assert.equal((await control({})).calls.filter((row) => row.path.endsWith('/documents')).length, 0)
  assert.equal((await purchases()).length, 0)

  let expectedPurchases = 0
  for (const [country, numberType, prefix, amount, sms, voice] of [
    ['CZ', 'mobile', '+420 730 000 ', '8.50', true, false],
    ['CZ', 'national', '+420 910 000 ', '4.25', false, true],
    ['CZ', 'toll-free', '+420 800 000 ', '12.75', false, true],
    ['GB', 'mobile', '+44 7700 900', '5.50', true, true],
  ]) {
    await choose(country)
    await messages('Approved').waitFor()
    let inventory = await loadInventory()
    if (country === 'CZ') {
      await messages('You can get calls and texts on separate numbers.').waitFor()
      await use('Calls only').click()
      assert.deepEqual(await type.locator('option').evaluateAll((options) => options.map((item) => item.value)),
        ['national', 'toll-free'])
      await use('Texts only').click()
      await messages('Mobile').waitFor()
      if (voice) {
        await use('Calls only').click()
        await type.selectOption(numberType)
        await messages(prefix + '789').waitFor()
        assert.deepEqual(await dialog.getByRole('listitem').allTextContents(), [789, 790, 791].map((n) => prefix + n))
        await messages('Approved').waitFor()
        assert.equal(await dialog.getByRole('button', { name: /^Add \d+ numbers? ·/ }).count(), 0)
        inventory = await loadInventory()
      }
    } else {
      await messages('These numbers support calls and texts.').waitFor()
      assert.equal(await dialog.getByRole('radio').count(), 0)
    }
    const { numbers, monthlyQuote } = (await inventory.json()).data
    const selected = (await directory()).applications.find((row) => inventory.url().includes('/' + row.id + '/'))
    assert.deepEqual([selected.businessId, selected.country, selected.numberType], [czechBusiness, country, numberType])
    assert.deepEqual([monthlyQuote.numberType, monthlyQuote.amount], [numberType, amount])
    assert.ok(numbers.every((row) => row.sms === sms && row.voice === voice && row.numberType === numberType))

    const boxes = dialog.getByRole('checkbox', { name: /^\+/ })
    await boxes.first().waitFor()
    assert.deepEqual(await boxes.evaluateAll((rows) => rows.map((row) => row.labels[0].textContent)),
      [789, 790, 791].map((suffix) => prefix + suffix))
    assert.equal(await messages('SMS is charged per message.').count(), sms ? 1 : 0)
    await boxes.nth(1).check()
    await button('Add 2 numbers · €' + (2 * Number(amount)).toFixed(2) + '/month').waitFor()
    await boxes.nth(0).uncheck()
    const buy = button('Add 1 number · €' + amount + '/month')
    if (numberType === 'toll-free') {
      await page.route(inventoryRoute, async (route) => {
        const response = await route.fetch()
        const body = await response.json()
        body.data.monthlyQuote = null
        await route.fulfill({ response, json: body })
      }, { times: 1 })
      await button('Show different numbers').click()
      await button('Refresh prices').waitFor()
      assert.equal(await dialog.getByRole('button', { name: /^Add \d+ numbers? ·/ }).count(), 0)
      await button('Refresh prices').click()
    }
    assert.equal((await purchases()).length, expectedPurchases)
    const [purchase] = await Promise.all([page.waitForResponse((response) => response.url().endsWith('/purchase')), buy.click()])
    assert.equal(purchase.status(), 200)
    const body = purchase.request().postDataJSON()
    assert.deepEqual([body.number, body.quoteId, body.requireSms, body.requireVoice], [prefix + '790', monthlyQuote.id, sms, voice])
    expectedPurchases++
    await messages(prefix + '790 · €' + amount + '/month').waitFor()
    if (!sms) assert.doesNotMatch(await dialog.innerText(), /texts are paid|SMS is charged/i)
    const returnUrl = page.url()
    const operationId = new URL(returnUrl).searchParams.get('operation')
    const checkout = 'https://checkout.stripe.com/c/pay/cs_test_sms_fixture'
    await page.route('https://checkout.stripe.com/**', (route) => route.fulfill({ contentType: 'text/plain', body: 'Fixture checkout' }))
    try {
      await button('Pay').click()
      await page.waitForURL(checkout)
      await page.getByText('Fixture checkout', { exact: true }).waitFor()
    } finally { await page.unroute('https://checkout.stripe.com/**') }
    await control({ operationId, paymentState: 'paid' })
    await page.goto(returnUrl)
    await page.waitForURL(/\/admin\/phone-numbers\/[a-f0-9-]+$/)
    if (!sms) {
      await page.getByRole('button', { name: 'Pause calls', exact: true }).waitFor()
      await page.getByRole('heading', { name: 'Which agent should answer calls?' }).waitFor()
      assert.doesNotMatch(await page.getByRole('main').last().innerText(), /prepaid credits|pause texts|text inbox/i)
    }
    const owned = (await directory()).numbers.filter((row) => row.number === body.number)
    assert.equal((await purchases()).length, expectedPurchases, 'Returning from checkout only completes the held purchase')
    assert.equal(owned.length, 1)
    assert.deepEqual([owned[0].applicationId, owned[0].smsCapable, owned[0].voiceCapable], [selected.id, sms, voice])
  }
  for (const prefix of ['+420 910 000 ', '+420 800 000 ']) {
    for (const suffix of [789, 791]) await control({ takeNumber: prefix + suffix })
  }
  await choose('CZ')
  await messages('These numbers can send and receive texts. Calls are unavailable.').waitFor()
  assert.equal(await dialog.getByRole('radio').count(), 0)
  assert.equal((await purchases()).length, 4)
  await control({ reset: true })
}
