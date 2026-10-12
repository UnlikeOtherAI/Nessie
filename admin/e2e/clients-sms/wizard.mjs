import assert from 'node:assert/strict'
import { teamId } from './seed.mjs'

const ukBusiness = '5cc81f55-3405-45e7-8685-112fe460ffff'
const czBusiness = '51116d69-9e0e-4605-8f3d-8f2cdd417736'

/** Provider wording that must never reach a person: requirement names, raw hints and machine values. */
const assertNoProviderSlop = async (page) => {
  const copy = await page.getByRole('dialog', { name: 'Add number', exact: true }).innerText()
  assert.doesNotMatch(copy, /Choose (any )?one of the following values|DIRECT_CUSTOMER|INDEPENDENT_SOFTWARE_VENDOR/)
  assert.doesNotMatch(copy,
    /Registration Authority|Business Classification|assigned to the end customer|Comments \(Optional\)/)
  assert.doesNotMatch(copy, /Add a new |Proof of Address|Authorization of Authorized Representative/)
}

/**
 * Add number from the country to a bought number: the business step appears only with a real choice, saved
 * answers and evidence are used without asking, and the number is preselected with its price on the button.
 */
export const verifyWizardJourneys = async ({ page, control, open, shot, flowShot, wizardMove, pass }) => {
  const dialog = page.getByRole('dialog', { name: 'Add number', exact: true })
  await control({ reset: true })
  await open('/admin/phone-numbers', 'Phone numbers')
  assert.equal(await page.getByRole('link', { name: 'Our businesses', exact: true }).count(), 0)
  await shot('01-numbers-home')
  await page.getByRole('button', { name: 'Add number', exact: true }).click()
  await dialog.waitFor()
  await page.getByLabel('Number country', { exact: true }).waitFor()
  const countries = await page.getByLabel('Number country', { exact: true }).locator('option').allTextContents()
  assert.deepEqual(countries.slice(1), [...countries.slice(1)].sort((left, right) => left.localeCompare(right, 'en-GB')),
    'Countries are sorted by their name in the person’s language')
  assert.equal(await page.getByLabel('Legal business', { exact: true }).count(), 0)
  await flowShot('02-country-first')
  await page.keyboard.press('Escape')
  await page.waitForURL((url) => url.pathname === '/admin/phone-numbers')
  await dialog.waitFor({ state: 'hidden' })

  // Two businesses: the one choice is asked once, with the approved one already chosen, and no confirmation.
  await page.getByRole('button', { name: 'Add number', exact: true }).click()
  await page.getByLabel('Number country', { exact: true }).selectOption('GB')
  await wizardMove('Next')
  assert.equal(await page.getByLabel('Legal business', { exact: true }).inputValue(), ukBusiness)
  assert.equal(await dialog.getByRole('button', { name: /Use a different business|Yes, use this business/ }).count(), 0)
  await flowShot('03-business-choice')
  await page.getByLabel('Legal business', { exact: true }).selectOption('new')
  await wizardMove('Next')
  await page.getByLabel(/^Legal business name/).waitFor()
  await page.getByLabel(/^Legal business name/).fill('Unsaved business')
  const draftUrl = page.url()
  await page.reload()
  assert.equal(await page.getByLabel(/^Legal business name/).inputValue(), 'Unsaved business')
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  await page.goto(draftUrl)
  assert.equal(await page.getByLabel(/^Legal business name/).inputValue(), 'Unsaved business')
  // Back reaches the choice with this new business still chosen, so Next returns to the same draft.
  await wizardMove('Back')
  await wizardMove('Next')
  assert.equal(await page.getByLabel(/^Legal business name/).inputValue(), 'Unsaved business')
  // Registration authority, classification and sub-assignment are Nessie's answers; the person gives the country.
  assert.equal(await page.getByLabel(/^Registered in/).inputValue(), '')
  await page.getByLabel(/^Registered in/).selectOption('CZ')
  const found = page.getByRole('img', { name: 'Found in the official business register', exact: true })
  const unknownLookup = page.waitForResponse((response) => response.url().endsWith('/api/sms/registers/CZ/DEMO-CZ-003'))
  for (const [label, value] of [
    ['Legal business name', 'Sample partner s.r.o.'], ['Business registration number', 'DEMO-CZ-003'],
    ['Business website', 'https://example.com'], ['Representative’s first name', 'Sam'],
    ['Representative’s last name', 'Example'], ['Representative’s mobile number', '+447700900900'],
    ['Representative’s work email', 'sam@example.com'],
  ]) await page.getByLabel(new RegExp('^' + label)).fill(value)
  // A number the register does not know gets no mark and no message; one it knows gets a tick, its legal name
  // and its registered office as the address to add, all still editable.
  await unknownLookup
  assert.equal(await found.count(), 0)
  await page.getByLabel(/^Business registration number/).fill('00006947')
  await found.waitFor()
  assert.equal(await page.getByLabel(/^Legal business name/).inputValue(), 'Ministerstvo financí')
  await flowShot('04a-register-found')
  await assertNoProviderSlop(page)
  assert.equal(await page.getByRole('radio').count(), 0, 'No classification or sub-assignment question')
  await page.getByRole('button', { name: 'Add a note', exact: true }).click()
  await page.getByLabel('Note for the reviewer', { exact: true }).fill('Sample note for the reviewer.')
  await page.getByText('Draft saved automatically.', { exact: true }).waitFor()
  const draftRoute = '**/api/sms/applications/*/draft'
  await page.route(draftRoute, (route) => route.abort(), { times: 1 })
  await page.getByLabel(/^Legal business name/).fill('Sample partner recovered s.r.o.')
  await page.getByRole('button', { name: 'Retry saving', exact: true }).waitFor()
  await page.getByRole('button', { name: 'Retry saving', exact: true }).click()
  await page.getByText('Draft saved automatically.', { exact: true }).waitFor()
  await page.reload()
  assert.equal(await page.getByLabel(/^Legal business name/).inputValue(), 'Sample partner recovered s.r.o.')
  assert.equal(await page.getByLabel(/^Registered in/).inputValue(), 'CZ')
  // A new business has no address yet: the document asks for one, then saves it in place.
  const address = page.getByRole('group', { name: 'Business address', exact: true })
  await address.getByLabel(/^Street address/).waitFor()
  assert.equal(await address.getByLabel(/^Street address/).inputValue(), 'Letenská 525/15')
  assert.equal(await address.getByLabel(/^Postcode/).inputValue(), '118 00')
  assert.equal(await address.getByLabel(/^Country/).inputValue(), 'CZ')
  for (const [label, value] of [['Business name', 'Sample partner s.r.o.'], ['Street address', 'Ukázková 1'],
    ['City', 'Praha'], ['Region / state', 'Praha'], ['Postcode', '110 00']]) {
    await address.getByLabel(new RegExp('^' + label)).fill(value)
  }
  await address.getByLabel(/^Country/).selectOption('CZ')
  await flowShot('04-new-business-requirements')
  await address.getByRole('button', { name: 'Save address', exact: true }).click()
  await address.getByRole('button', { name: 'Save', exact: true }).click()
  await address.getByRole('button', { name: 'Replace', exact: true }).waitFor()
  await page.getByText('Draft saved automatically.', { exact: true }).waitFor()
  await wizardMove('Next')
  assert.equal(await page.getByLabel('Application contact email', { exact: false }).inputValue(), 'sam@example.com')
  await dialog.getByText('The phone-number provider reviews the application for United Kingdom.', { exact: false }).waitFor()
  await dialog.getByText('Czechia', { exact: true }).waitFor()
  await page.getByLabel('Application contact email', { exact: false }).fill('applications@example.com')
  await page.getByText('Draft saved automatically.', { exact: true }).waitFor()
  await page.reload()
  assert.equal(await page.getByLabel('Application contact email', { exact: false }).inputValue(), 'applications@example.com')
  await assertNoProviderSlop(page)
  assert.equal(await dialog.getByText('Business address', { exact: true }).count(), 1,
    'A document named for its slot is said once')
  await flowShot('05-review-before-submit')
  await page.getByRole('button', { name: 'Submit sample application', exact: true }).click()
  await page.getByText('The provider review is pending.', { exact: false }).waitFor()
  await flowShot('06-application-pending')
  pass('Two businesses ask once; a new business is entered once, with registration, classification and sub-assignment answered by Nessie')

  // No business: the application starts at once; several documents each take their own accepted types.
  await control({ reset: true, scenario: 'empty' })
  await open('/admin/phone-numbers/new', 'Add number')
  await page.getByLabel('Number country', { exact: true }).selectOption('CZ')
  await wizardMove('Next')
  await page.getByLabel(/^Legal business name/).fill('First company s.r.o.')
  await page.getByLabel(/^Business registration number/).fill('DEMO-FIRST')
  await page.getByLabel(/^Representative’s first name/).fill('Alex')
  await page.getByLabel(/^Representative’s last name/).fill('Example')
  await page.getByText('Draft saved automatically.', { exact: true }).waitFor()
  await assertNoProviderSlop(page)
  await page.getByLabel('Document type', { exact: true }).selectOption('passport')
  for (const [label, name] of [['Business registration document', 'register.pdf'], ['Government-issued ID or Passport', 'passport.pdf'],
    ['Power of attorney', 'authority.pdf']]) {
    const group = page.getByRole('group', { name: label, exact: true })
    const upload = page.waitForResponse((response) => response.url().endsWith('/documents') && response.status() === 200)
    await page.getByLabel('Upload ' + label, { exact: true }).setInputFiles({
      name, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 sample only'),
    })
    await group.getByRole('button', { name: 'Upload', exact: true }).click()
    await upload
    await group.getByText(name, { exact: true }).waitFor()
  }
  await page.getByText('Draft saved automatically.', { exact: true }).waitFor()
  await flowShot('07-documents-uploaded', 'Power of attorney')
  const firstApplication = new URL(page.url()).searchParams.get('application')
  await page.reload()
  assert.equal(await page.getByLabel(/^Legal business name/).inputValue(), 'First company s.r.o.')
  await page.getByRole('group', { name: 'Government-issued ID or Passport', exact: true }).getByText('passport.pdf', { exact: true }).waitFor()
  await open('/admin/phone-numbers/new?country=CZ', 'Add number')
  await wizardMove('Next')
  await page.getByLabel(/^Legal business name/).waitFor()
  assert.equal(new URL(page.url()).searchParams.get('application'), firstApplication)
  pass('No business starts the application directly; each document requirement offers its own accepted types and resumes')

  // One business: nothing to choose, so its approved application opens on the number, with Applying as · Change.
  await control({ reset: true, scenario: 'single' })
  await open('/admin/phone-numbers/new?country=GB', 'Add number')
  await wizardMove('Next')
  assert.equal(new URL(page.url()).searchParams.get('step'), 'chooseNumber')
  await dialog.getByText('Applying as UnlikeOtherAI Ltd', { exact: true }).waitFor()
  await dialog.getByRole('button', { name: 'Change', exact: true }).waitFor()
  await wizardMove('Back')
  await page.getByLabel('Number country', { exact: true }).selectOption('DE')
  await page.waitForURL((url) => url.searchParams.get('country') === 'DE' && !url.searchParams.has('step'))
  await page.getByText('German mobile numbers require', { exact: false }).waitFor()
  await wizardMove('Next')
  assert.equal(await page.getByLabel('Legal business', { exact: true }).count(), 0)
  // Saved answers prefill; the address already on file is used without asking.
  await page.waitForFunction(() => [...document.querySelectorAll('input')]
    .some((input) => input.value === 'DEMO-UK-001'))
  assert.equal(await page.getByLabel(/^Legal business name/).inputValue(), 'UnlikeOtherAI Ltd')
  assert.equal(await page.getByLabel(/^Business registration number/).inputValue(), 'DEMO-UK-001')
  assert.equal(await page.getByLabel(/^Representative’s work email/).inputValue(), 'alex@example.com')
  await page.getByRole('group', { name: 'Business address', exact: true }).getByText('Business address', { exact: true }).waitFor()
  await page.getByRole('group', { name: 'Business address', exact: true }).getByRole('button', { name: 'Replace', exact: true }).waitFor()
  // An unknown key keeps the generic path: a label from the machine key, a choice from the stated values.
  // A strip too wide for the phone becomes the shared dropdown; either is the same choice control.
  await page.getByRole('radiogroup', { name: 'Business entity type', exact: true })
    .or(page.getByRole('button', { name: 'Business entity type', exact: true })).waitFor()
  await page.getByLabel(/^Business tax id/).waitFor()
  await page.getByText('Steuernummer or USt-IdNr.', { exact: false }).waitFor()
  await page.getByText('Draft saved automatically.', { exact: true }).waitFor()
  await assertNoProviderSlop(page)
  await flowShot('08-prefilled-requirements')
  pass('One business skips the choice; saved answers and evidence prefill; unknown keys take the generic path')

  // An existing pending application resumes on its status instead of duplicating.
  await control({ reset: true })
  await open('/admin/phone-numbers/new?country=CZ', 'Add number')
  await wizardMove('Next')
  await page.getByLabel('Legal business', { exact: true }).selectOption(czBusiness)
  await wizardMove('Next')
  await page.getByText('The provider review is pending.', { exact: false }).waitFor()
  assert.ok(page.url().includes('application=fa3b0969-d3ce-477b-8931-9723e9fc3534'))
  await open('/admin/phone-numbers/new?country=FR', 'Add number')
  await page.getByText('Current requirements have not been verified', { exact: false }).waitFor()
  assert.ok(await page.getByRole('button', { name: 'Next', exact: true }).isDisabled())
  await page.getByLabel('Number country', { exact: true }).selectOption('US')
  await page.getByText('No SMS-capable mobile-number inventory', { exact: false }).waitFor()
  assert.ok(await page.getByRole('button', { name: 'Next', exact: true }).isDisabled())
  pass('A pending application resumes; unverified requirements and unavailable inventory cannot start one')

  // Choose number: ticks only, the first number ticked for the person; names come on their own step after Next.
  await page.evaluate(() => Object.keys(localStorage).filter((key) => key.includes(':sms-purchase:'))
    .forEach((key) => localStorage.removeItem(key)))
  await open('/admin/phone-numbers/new', 'Add number')
  await page.getByLabel('Number country', { exact: true }).selectOption('GB')
  await wizardMove('Next')
  await wizardMove('Next')
  const box = (number) => dialog.getByRole('checkbox', { name: number, exact: true })
  assert.equal(await box('+44 7700 900789').isChecked(), true)
  assert.equal(await box('+44 7700 900790').isChecked(), false)
  assert.equal(await dialog.getByLabel(/^Number name/).count(), 0, 'No name field while choosing')
  assert.equal(await dialog.getByLabel('Description', { exact: true }).count(), 0)
  await dialog.getByText('SMS is charged per message.', { exact: true }).waitFor()
  const showOther = dialog.getByRole('button', { name: 'Show other numbers', exact: true })
  const [listTop, buttonBox] = [await box('+44 7700 900789').boundingBox(), await showOther.boundingBox()]
  assert.ok(buttonBox && listTop && buttonBox.y < listTop.y, 'Show other numbers sits above the list')
  await flowShot('09-choose-number')
  // Digits to include search the provider for a memorable number; one digit is not a search.
  const digits = dialog.getByLabel('Digits to include', { exact: true })
  await digits.fill('7a')
  assert.equal(await digits.inputValue(), '7', 'Digits only')
  assert.ok(await showOther.isDisabled())
  await digits.fill('790')
  await showOther.click()
  await box('+44 7700 900789').waitFor({ state: 'detached' })
  assert.equal(await box('+44 7700 900790').isChecked(), true, 'The first number found is ticked')
  await digits.fill('12345')
  await digits.press('Enter')
  await dialog.getByText('No numbers with those digits right now. Try different digits.', { exact: true }).waitFor()
  await digits.fill('')
  await showOther.click()
  await box('+44 7700 900789').waitFor()
  // A new read keeps ticks it still offers; when it offers none of them, its first number is ticked.
  await box('+44 7700 900791').click()
  await box('+44 7700 900789').click()
  await control({ takeNumber: '+44 7700 900791' })
  await page.route('**/api/sms/applications/*/inventory', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 800)); await route.continue()
  }, { times: 1 })
  await showOther.click()
  // While the new list is read, a spinner stands where the list was.
  await dialog.getByRole('status').filter({ hasText: 'Finding numbers…' }).waitFor()
  assert.equal(await dialog.getByRole('checkbox').count(), 0)
  await box('+44 7700 900791').waitFor({ state: 'detached' })
  assert.equal(await box('+44 7700 900789').isChecked(), true)
  await box('+44 7700 900790').click()
  await box('+44 7700 900789').click()
  await page.reload()
  assert.equal(await box('+44 7700 900790').isChecked(), true)
  assert.equal(await box('+44 7700 900789').isChecked(), false)
  await wizardMove('Next')
  await dialog.getByRole('heading', { name: 'Name your numbers', exact: true }).waitFor()
  const name = dialog.getByLabel('+44 7700 900790', { exact: true })
  assert.equal(await name.getAttribute('placeholder'), '+44 7700 900790')
  await name.fill('Partnerships')
  await page.reload()
  assert.equal(await dialog.getByLabel('+44 7700 900790', { exact: true }).inputValue(), 'Partnerships')
  const buy = dialog.getByRole('button', { name: 'Add 1 number · EUR 5.50/month', exact: true })
  await buy.waitFor()
  await flowShot('09b-name-numbers')
  // Somebody else takes the chosen number: the refusal names it at the top, in view and focused, with its code,
  // and the list is read again without it.
  await control({ takeNumber: '+44 7700 900790' })
  await buy.click()
  const refusal = dialog.getByRole('alert').filter({ hasText: '+44 7700 900790 wasn’t added. That number has just '
    + 'been taken. Choose another one.' })
  await refusal.waitFor()
  await refusal.getByText('Code: NUMBER_UNAVAILABLE', { exact: true }).waitFor()
  assert.ok(await refusal.evaluate((node) => node === document.activeElement), 'The refusal takes focus')
  assert.ok(await refusal.evaluate((node) => { const box = node.getBoundingClientRect()
    return box.top >= 0 && box.bottom <= innerHeight }), 'The refusal is in view')
  await flowShot('09a-number-taken')
  await wizardMove('Back')
  await box('+44 7700 900790').waitFor({ state: 'detached' })
  assert.equal(await box('+44 7700 900789').isChecked(), true)
  await wizardMove('Next')
  await dialog.getByLabel('+44 7700 900789', { exact: true }).fill('Partnerships')
  await buy.click()
  await page.getByRole('heading', { name: 'Partnerships', exact: true }).waitFor()
  // Several teams: the number asks which team first; messaging then sets itself up.
  await page.getByRole('heading', { name: 'Which team will use this number?', exact: true }).waitFor()
  await flowShot('10-which-team')
  await page.getByLabel('Assigned team', { exact: true }).selectOption(teamId)
  await page.getByRole('button', { name: 'Use this team', exact: true }).click()
  await page.getByRole('heading', { name: 'Which team will use this number?', exact: true }).waitFor({ state: 'detached' })
  await page.getByRole('button', { name: 'Set up messaging', exact: true }).waitFor({ state: 'detached' })
  await page.reload()
  assert.equal(await page.getByLabel('Assigned team', { exact: true }).inputValue(), teamId)
  assert.equal(await page.getByText('Responsible agent', { exact: true }).count(), 0)
  const { calls } = await control({})
  assert.equal(calls.filter((call) => call.path.endsWith('/routing')).length, 1, 'Messaging set up once, by itself')
  await flowShot('11-number-ready')
  pass('Numbers ticked then named, other numbers on request, priced button, a taken number named in place, team asked once, messaging set up automatically')
  return new URL(page.url()).pathname
}
