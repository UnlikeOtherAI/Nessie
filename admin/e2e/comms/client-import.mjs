import { clientImportFixture } from './client-import-fixture.mjs'
import { walkImportEdges } from './client-import-edges.mjs'
import {
  assert, called, executes, field, fill, holds, importedFile, openAdd, plain, readFile, reviewTitle, shot, tagged,
  words,
} from './client-import-steps.mjs'

const expectInlineValidation = process.env.FORM_VALIDATION_EXPECT_INLINE !== '0'

/**
 * Add contacts, walked through the real Contacts page, sidebar and dialog over
 * a mocked HTTP boundary (docs/testing/client-import-e2e.md): a file whose
 * columns need a hand, pasted text, a Mailchimp sign-in read a page at a time,
 * what HubSpot says in each of its states, pausing and carrying on, another
 * account's reference, and the team's lists.
 */
/** A file whose columns need a hand, a new list, every outcome, and the list it made. */
const walkFile = async ({ adminUrl, browser, createCommsFixtures, createPage, shots }) => {
  const copy = words()
  const { add, imp, lists } = copy
  const fixture = clientImportFixture(createCommsFixtures, { modelFailure: true, total: 28 })
  const { context, page } = await createPage(browser, fixture, 1440, 900)
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  try {
    const dialog = await openAdd(page, adminUrl)
    const bounds = await page.getByRole('main').getByRole('button', { name: add.title, exact: true }).first().boundingBox()
    assert(bounds.x > 1000 && bounds.y < 140, 'Add contacts is not in the top-right header')
    await shot(page, shots, 'by-hand')
    await dialog.getByRole('tab', { name: add.ways.import, exact: true }).click()
    for (const source of ['file', 'linkedin', 'mailchimp', 'hubspot']) {
      await dialog.getByRole('radio', { name: add.sources[source], exact: true }).waitFor()
    }
    assert(await dialog.getByRole('button', { name: add.continue, exact: true }).isDisabled(), 'Continue was offered with nothing to read')
    await shot(page, shots, 'import-file')
    await dialog.locator('input[type=file]').setInputFiles(importedFile)
    await dialog.getByText('clients.txt', { exact: true }).waitFor()
    await dialog.getByRole('button', { name: add.continue, exact: true }).click()

    // The model could not read the columns: the person says what each one holds.
    await dialog.getByText(plain(imp.columnsFailed), { exact: true }).waitFor()
    const column = (index) => holds(dialog, copy, index)
    assert(await column(0).inputValue() === 'ignore', 'A failed model faked a successful suggestion')
    assert(called(fixture, '/prepare').length === 1, 'The source was not prepared once, unasked')
    const proceed = dialog.getByRole('button', { name: add.continue, exact: true })
    await dialog.getByText(imp.mappingErrors.name, { exact: true }).waitFor()
    assert(await proceed.isDisabled(), 'Continue was offered with no column holding the name')
    await shot(page, shots, 'columns-failed')
    await dialog.getByRole('button', { name: tagged(imp.columnsFailed, 'again'), exact: true }).click()
    await dialog.getByText(imp.columnsIntro, { exact: true }).waitFor()
    assert(await column(0).inputValue() === 'existing:name', 'Try again did not put the suggestion in')
    // A file of two worksheets keeps its worksheet and header row a link away.
    await dialog.getByRole('button', { name: imp.changeSheet, exact: true }).click()
    await field(dialog, imp.sheet).waitFor()
    await dialog.getByRole('button', { name: add.review.back, exact: true }).click()
    await dialog.getByText(imp.columnsIntro, { exact: true }).waitFor()
    // A field chosen twice is said in the person's words, and holds Continue back.
    await column(4).selectOption('existing:email')
    await dialog.getByText(fill(imp.mappingErrors.twice, { field: 'Email' }), { exact: true }).waitFor()
    assert(await proceed.isDisabled(), 'Continue was offered with Email chosen for two columns')
    await column(4).selectOption('ignore')
    await column(3).selectOption('new')
    await dialog.getByText(imp.mappingErrors.unnamed, { exact: true }).waitFor()
    await dialog.getByRole('textbox', {
      name: fill(imp.newDetailLabel, { column: fill(imp.unnamedColumn, { number: '4' }) }), exact: true,
    }).fill('Preferred language')
    await dialog.getByText('<script>literal</script>', { exact: true }).waitFor()
    assert(await dialog.locator('script').count() === 0, 'Sample text executed as markup')
    await shot(page, shots, 'columns')
    await proceed.click()

    // Everyone the file holds, each with a tick; the one who cannot be added says why and has none to give.
    await dialog.getByRole('heading', { name: reviewTitle(copy, 28, 'clients.txt'), exact: true }).waitFor()
    await dialog.getByText(fill(add.review.blank_one, { shown: '1' }), { exact: false }).waitFor()
    await dialog.getByText(fill(add.review.problems_one, { shown: '1' }), { exact: false }).waitFor()
    const used = dialog.getByText(fill(add.review.columns, { fields: 'Name, Email, Preferred language' }), { exact: true })
    assert(await used.getAttribute('title') === fill(add.review.columnsUnused, { headers: 'Name, Internal' }),
      'The columns left out are not named where a person looks for them')
    // Changing the columns and going back lands on the same people.
    await dialog.getByRole('button', { name: add.review.columnsChangeLabel, exact: true }).click()
    await dialog.getByText(imp.columnsIntro, { exact: true }).waitFor()
    await dialog.getByRole('button', { name: add.review.back, exact: true }).click()
    await dialog.getByRole('heading', { name: reviewTitle(copy, 28, 'clients.txt'), exact: true }).waitFor()
    await dialog.getByRole('button', { name: add.review.showThem, exact: true }).click()
    await dialog.getByRole('checkbox', { name: 'Person 2', exact: true }).waitFor({ state: 'detached' })
    await dialog.getByRole('button', { name: add.review.showEveryone, exact: true }).click()
    const refused = dialog.getByRole('checkbox', { name: 'Person 29', exact: true })
    assert(await refused.isDisabled() && !(await refused.isChecked()), 'A row that cannot be added could be ticked')
    await dialog.getByText(imp.errors.invalidEmail, { exact: false }).waitFor()
    const ticked = (count) => dialog.getByText(fill(add.review.ticked, { ticked: String(count), total: '27' }), { exact: true })
    await ticked(27).waitFor()
    await dialog.getByRole('checkbox', { name: 'Person 2', exact: true }).uncheck()
    await ticked(26).waitFor()
    assert(executes(fixture).length === 0 && called(fixture, '/choice', 'PUT').length === 0, 'Checking the people wrote something')
    await shot(page, shots, 'review')
    await field(dialog, add.list.label).selectOption('__new__')
    await field(dialog, add.list.name).fill('Workshop guests')
    await shot(page, shots, 'review-new-list')
    await dialog.getByRole('button', { name: fill(add.review.addToList, { shown: '26', list: 'Workshop guests' }), exact: true }).click()

    await dialog.getByRole('heading', { name: fill(add.done.title_other, { shown: '23' }), exact: true }).waitFor()
    const list = fixture.lists.find((row) => row.name === 'Workshop guests')
    const choice = called(fixture, '/choice', 'PUT')[0].body
    assert(list && choice.listId === list.id, 'The people were not sent to the list named in the dialog')
    const sent = choice.includedOrdinals
    assert(sent.length === 26 && !sent.includes(2) && !sent.includes(29),
      'The choice was not exactly the ticked people who can be added')
    assert(fixture.maxActive === 1 && executes(fixture).length === 6, 'Authenticated pages were not serialized')
    assert(executes(fixture).every((call) => call.body.mappingHash === 'b'.repeat(64)), 'Execution used the pre-confirm mapping hash')
    await dialog.getByText(fill(add.done.existingList_one, { shown: '1', list: 'Workshop guests' }), { exact: false }).waitFor()
    await dialog.getByText(imp.uncertainCaution, { exact: true }).waitFor()
    await dialog.getByText(fill(add.done.notAdded_other, { shown: '2' }), { exact: false }).waitFor()
    await shot(page, shots, 'done')

    await dialog.getByRole('button', { name: add.done.seeWhich, exact: true }).click()
    const receipts = dialog.getByRole('table', { name: imp.resultsRows })
    const replay = receipts.getByRole('button', { name: imp.retryRow, exact: true })
    await replay.waitFor()
    await shot(page, shots, 'receipts')
    const downloadEvent = page.waitForEvent('download')
    await dialog.getByRole('button', { name: imp.downloadIssues, exact: true }).click()
    assert((await downloadEvent).suggestedFilename() === 'client-import-issues.csv', 'Issues CSV download lost its filename')
    assert(fixture.importCalls.find((call) => call.pathname.endsWith('/issues.csv')).authorization,
      'Issues CSV bypassed authenticated API access')
    await replay.click()
    await replay.waitFor({ state: 'detached' })
    assert(fixture.batch.counts.uncertain === 0 && fixture.batch.counts.imported === 24, 'Deliberate replay did not reconcile counts')
    await dialog.getByRole('button', { name: add.review.back, exact: true }).click()
    await dialog.getByRole('heading', { name: fill(add.done.title_other, { shown: '24' }), exact: true }).waitFor()

    // The list the import made is a page of its own and a row in the menu.
    await dialog.getByRole('button', { name: fill(add.done.openList, { list: 'Workshop guests' }), exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    await page.getByRole('heading', { name: 'Workshop guests', exact: true }).waitFor()
    assert(!new URL(page.url()).searchParams.has('importId'), 'A finished import stayed in the address')
    assert(new URL(page.url()).searchParams.get('list') === list.id, 'Open list did not open the list')
    const table = page.getByRole('main').getByRole('table')
    await table.getByRole('link', { name: 'Imported 3', exact: true }).waitFor()
    await page.getByRole('navigation', { name: 'Clients' }).getByRole('link', { name: /Workshop guests/ }).waitFor()
    await shot(page, shots, 'list-page')
    const size = fixture.members.get(list.id).length
    await table.getByRole('button', { name: fill(lists.rowAction, { action: lists.remove, name: 'Imported 3' }), exact: true }).click()
    await table.getByRole('link', { name: 'Imported 3', exact: true }).waitFor({ state: 'detached' })
    assert(fixture.members.get(list.id).length === size - 1, 'Remove did not take the person out of the list')

    // An existing person joins a list from their row in People.
    await page.getByRole('navigation', { name: 'Clients' }).getByRole('link', { name: 'People', exact: true }).click()
    await page.waitForURL((url) => url.searchParams.get('view') === 'people' && !url.searchParams.has('list'))
    await page.getByRole('main').getByRole('button', {
      name: fill(lists.rowAction, { action: lists.addOne.action, name: 'Imported 3' }), exact: true }).click()
    const adding = page.getByRole('dialog', { name: fill(lists.addOne.title, { name: 'Imported 3' }), exact: true })
    await field(adding, add.list.label).selectOption('__new__')
    await adding.getByRole('button', { name: lists.addOne.submit, exact: true }).click()
    if (expectInlineValidation) {
      const listName = field(adding, add.list.name)
      assert(await listName.getAttribute('aria-invalid') === 'true', 'An empty new list name had no inline error')
      await adding.getByRole('alert').getByText('Required', { exact: true }).waitFor()
    }
    await shot(page, shots, 'add-to-list-empty-name')
    await field(adding, add.list.label).selectOption(list.id)
    await adding.getByRole('button', { name: lists.addOne.submit, exact: true }).click()
    await adding.waitFor({ state: 'detached' })
    assert(fixture.members.get(list.id).includes('imported-3'), 'Add to list did not put the record in the list')
    assert(errors.length === 0, `Add contacts browser errors: ${errors.join('\n')}`)
  } finally { await context.close() }
}

/** The columns at a laptop's width and a phone's: a phone stacks them, one under another, never sideways. */
const walkColumnsWidths = async ({ adminUrl, browser, createCommsFixtures, createPage, shots }) => {
  const copy = words()
  const { add, imp, lists, menu } = copy
  for (const width of [1280, 390]) {
    const fixture = clientImportFixture(createCommsFixtures, { modelFailure: true })
    const { context, page } = await createPage(browser, fixture, width, 844)
    try {
      const dialog = await openAdd(page, adminUrl)
      await readFile(dialog)
      await dialog.getByRole('button', { name: imp.changeSheet, exact: true }).click()
      const headerRow = field(dialog, imp.headerRow)
      await headerRow.fill('')
      await dialog.getByRole('button', { name: add.continue, exact: true }).click()
      if (expectInlineValidation) {
        assert(await headerRow.getAttribute('aria-invalid') === 'true', `${width}px: an empty header row had no inline error`)
        await dialog.getByRole('alert').getByText('Required', { exact: true }).waitFor()
      }
      await shot(page, shots, `sheet-header-required-${width}`)
      await headerRow.fill('99')
      await dialog.getByRole('button', { name: add.continue, exact: true }).click()
      if (expectInlineValidation) {
        assert(await headerRow.getAttribute('aria-invalid') === 'true', `${width}px: an out-of-range header row had no inline error`)
        await dialog.getByRole('alert').getByText(fill(imp.headerInvalid, { max: '9' }), { exact: true }).waitFor()
      }
      await shot(page, shots, `sheet-header-out-of-range-${width}`)
      await headerRow.fill('1')
      await dialog.getByRole('button', { name: add.continue, exact: true }).click()
      await dialog.getByText(plain(imp.columnsFailed), { exact: true }).waitFor()
      await holds(dialog, copy, 3).selectOption('new')
      await shot(page, shots, `columns-${width}`)
      const sideways = await dialog.locator('.admin-expandable-table__viewport')
        .evaluate((viewport) => viewport.scrollWidth - viewport.clientWidth)
      assert(sideways <= 1, `${width}px: the columns scroll sideways by ${sideways}px`)
      const box = await dialog.boundingBox()
      assert(box.x >= 0 && box.x + box.width <= width + 1, `${width}px: the columns step escapes the viewport`)
      // However far the columns run, the step scrolls to what is missing and its buttons.
      await dialog.getByRole('button', { name: add.continue, exact: true }).scrollIntoViewIfNeeded()
      await shot(page, shots, `columns-${width}-end`)
      await dialog.getByRole('button', { name: tagged(imp.columnsFailed, 'again'), exact: true }).click()
      await dialog.getByText(imp.columnsIntro, { exact: true }).waitFor()
      await dialog.getByRole('button', { name: add.continue, exact: true }).click()
      await dialog.getByRole('heading', { name: reviewTitle(copy, 8, 'clients.txt'), exact: true }).waitFor()
      await shot(page, shots, `review-${width}`)

      // The web phone tab bar has no Clients list-creation menu. Keep this focused
      // journey on the sheet and import validation states that exist at both widths.
      if (process.env.COMMS_IMPORT_VALIDATION_ONLY === '1' && width === 390) continue

      // The Contacts menu's standalone new-list dialog uses the same submit-time
      // inline error on desktop and phone widths.
      await page.goto(`${adminUrl}/comms/inbox`, { waitUntil: 'domcontentloaded' })
      const contactsNav = page.getByRole('navigation', { name: 'Clients' })
      await contactsNav.getByRole('button', { name: menu.contactsMenu, exact: true }).click()
      await page.getByRole('menuitem', { name: menu.newList, exact: true }).click()
      const newList = page.getByRole('dialog', { name: lists.new.title, exact: true })
      const createList = newList.getByRole('button', { name: lists.new.submit, exact: true })
      if (expectInlineValidation || await createList.isEnabled()) await createList.click()
      if (expectInlineValidation) {
        const name = field(newList, lists.new.name)
        assert(await name.getAttribute('aria-invalid') === 'true', `${width}px: an empty list name had no inline error`)
        await newList.getByRole('alert').getByText('Required', { exact: true }).waitFor()
      }
      await shot(page, shots, `new-list-empty-submit-${width}`)
      await field(newList, lists.new.name).fill('Phone proof list')
      await createList.click()
      await page.getByRole('heading', { name: 'Phone proof list', exact: true }).waitFor()
    } finally { await context.close() }
  }
}

/** Pasted text, read into people who join a list the team already has. */
const walkText = async ({ adminUrl, browser, createCommsFixtures, createPage, shots }) => {
  const copy = words()
  const { add } = copy
  const fixture = clientImportFixture(createCommsFixtures, { total: 4 })
  const prague = fixture.addList('Prague leads')
  const { context, page } = await createPage(browser, fixture, 1440, 900)
  try {
    const dialog = await openAdd(page, adminUrl)
    await dialog.getByRole('tab', { name: add.ways.paste, exact: true }).click()
    const find = dialog.getByRole('button', { name: add.paste.find, exact: true })
    assert(await find.isDisabled(), 'Find contacts was offered for no text')
    const notes = 'Ahoj, posílám kontakty: Jana Nováková (Acme), jana@acme.cz. 山田太郎さん, taro@example.co.jp'
    await field(dialog, add.paste.label).fill(notes)
    await shot(page, shots, 'paste')
    await find.click()
    await dialog.getByRole('heading', { name: reviewTitle(copy, 4, add.theText), exact: true }).waitFor()
    const staged = called(fixture, '/customer-imports')[0].body
    assert(staged.source.kind === 'text' && staged.source.text === notes, 'The pasted text was not sent whole')
    await field(dialog, add.list.label).selectOption(prague.id)
    await dialog.getByRole('button', { name: fill(add.review.addToList, { shown: '3', list: 'Prague leads' }), exact: true }).click()
    // Of the three: one is added, one was already a contact, one the CRM refused.
    await dialog.getByRole('heading', { name: fill(add.done.title_one, { shown: '1' }), exact: true }).waitFor()
    assert(called(fixture, '/contact-lists').length === 0, 'Choosing an existing list made a new one')
    assert(fixture.members.get(prague.id).length === 2, 'The added and the already-existing person did not both join the list')
    await dialog.getByText(fill(add.done.notAdded_one, { shown: '1' }), { exact: false }).waitFor()
    await shot(page, shots, 'text-done')
    await dialog.getByRole('button', { name: add.done.close, exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    assert(!new URL(page.url()).searchParams.has('importId'), 'Done left the finished import in the address')
  } finally { await context.close() }
}

/** A Mailchimp sign-in read a page at a time, and what each other source says for itself. */
const walkSources = async ({ adminUrl, browser, createCommsFixtures, createPage, shots }) => {
  const copy = words()
  const { add } = copy
  const fixture = clientImportFixture(createCommsFixtures, { linkedin: true })
  const { context, page } = await createPage(browser, fixture, 1440, 900)
  try {
    // The service's own page opens in a window of its own; here that window is only recorded.
    await context.addInitScript(() => {
      window.__opened = []
      window.open = (url) => {
        window.__opened.push(String(url))
        return { close() {}, closed: false, focus() {}, opener: null }
      }
    })
    const dialog = await openAdd(page, adminUrl)
    await dialog.getByRole('tab', { name: add.ways.import, exact: true }).click()
    await dialog.getByRole('radio', { name: 'Mailchimp', exact: true }).click()
    const proceed = dialog.getByRole('button', { name: add.continue, exact: true })
    await dialog.getByRole('button', { name: fill(add.signIn.connect, { service: 'Mailchimp' }), exact: true }).click()
    const waiting = dialog.getByRole('button', { name: fill(add.signIn.waiting, { service: 'Mailchimp' }), exact: true })
    await waiting.waitFor()
    assert(await waiting.isDisabled() && await proceed.isDisabled(), 'An unfinished sign-in could be read through')
    // The window opens once the server has said where the sign-in is.
    await page.waitForFunction(() => window.__opened.length === 1)
    assert((await page.evaluate(() => window.__opened))[0] === 'https://sign-in.example.test/mailchimp?state=fixture',
      'The sign-in did not open the address the server gave')
    await shot(page, shots, 'mailchimp-waiting')
    fixture.authorize()
    await dialog.getByText(fill(add.mailchimp.connectedAs, { account: 'Acme Newsletters' }), { exact: true }).waitFor()
    assert(await proceed.isDisabled(), 'Continue was offered before an audience was chosen')
    await field(dialog, add.mailchimp.audience).selectOption('a1')
    await shot(page, shots, 'mailchimp-connected')
    await proceed.click()
    await dialog.getByText(fill(add.reading.soFar_other, { shown: '500' }), { exact: true }).waitFor()
    await shot(page, shots, 'reading')
    await dialog.getByRole('heading', { name: reviewTitle(copy, 8, 'Newsletter'), exact: true }).waitFor()
    const staged = called(fixture, '/customer-imports')[0].body.source
    assert(staged.kind === 'mailchimp' && staged.audienceId === 'a1' && staged.sessionId, 'The audience was not read through the sign-in')
    assert(called(fixture, '/read').length === 2, 'Reading did not ask again until the source was done')

    // Back discards what was read, and the other sources say what they need.
    await dialog.getByRole('button', { name: add.review.back, exact: true }).click()
    await dialog.getByRole('radio', { name: 'HubSpot', exact: true }).click()
    assert(!new URL(page.url()).searchParams.has('importId'), 'Back kept the discarded import in the address')
    await dialog.getByText(fill(add.hubspot.connectedAs, { account: '4455' }), { exact: true }).waitFor()
    const which = field(dialog, add.hubspot.which)
    await which.getByRole('option', { name: fill(add.countedChoice, { name: 'Webinar sign-ups', count: '212' }) }).waitFor({ state: 'attached' })
    assert(await which.getByRole('option').allTextContents().then((all) => all.includes('Partners')), 'A list with no size was dropped')
    assert(await proceed.isEnabled(), 'All contacts needs no further choice')
    await shot(page, shots, 'hubspot')
    await dialog.getByRole('radio', { name: 'LinkedIn', exact: true }).click()
    await dialog.getByRole('button', { name: fill(add.signIn.connect, { service: 'LinkedIn' }), exact: true }).waitFor()
    assert((await dialog.locator('input[type=file]').getAttribute('accept')).includes('.zip'), 'LinkedIn’s own archive cannot be chosen')
    await shot(page, shots, 'linkedin')
  } finally { await context.close() }

  // A source is drawn only where it has something to say.
  const states = [
    [{ hubspot: { state: 'is_crm', account: '4455' } }, add.hubspot.sameCrm, add.hubspot.openPeople],
    [{ hubspot: { state: 'forbidden', account: null } }, add.hubspot.forbidden, null],
    [{ hubspot: { state: 'not_connected', account: null }, superAdmin: true }, add.hubspot.notConnected, add.hubspot.connect],
  ]
  for (const [options, text, link] of states) {
    const state = clientImportFixture(createCommsFixtures, options)
    const screen = await createPage(browser, state, 1280, 900)
    try {
      const dialog = await openAdd(screen.page, adminUrl)
      await dialog.getByRole('tab', { name: add.ways.import, exact: true }).click()
      await dialog.getByRole('radio', { name: 'HubSpot', exact: true }).click()
      await dialog.getByText(text, { exact: true }).waitFor()
      if (link) await dialog.getByRole('link', { name: link, exact: true }).waitFor()
      assert(await dialog.getByRole('button', { name: add.continue, exact: true }).isDisabled(), 'HubSpot offered a read it cannot make')
    } finally { await screen.context.close() }
  }
  const bare = clientImportFixture(createCommsFixtures, {
    hubspot: { state: 'not_connected', account: null }, mailchimp: false, text: false })
  const plain = await createPage(browser, bare, 1280, 900)
  try {
    const dialog = await openAdd(plain.page, adminUrl)
    assert(await dialog.getByRole('tab', { name: add.ways.paste, exact: true }).count() === 0, 'Paste text was offered with no model to read it')
    await dialog.getByRole('tab', { name: add.ways.import, exact: true }).click()
    await dialog.getByRole('radio', { name: 'LinkedIn', exact: true }).waitFor()
    for (const absent of ['Mailchimp', 'HubSpot']) {
      assert(await dialog.getByRole('radio', { name: absent, exact: true }).count() === 0, `${absent} was offered where it cannot work`)
    }
    assert(await dialog.getByRole('button', { name: fill(add.signIn.connect, { service: 'LinkedIn' }) }).count() === 0,
      'A LinkedIn sign-in was offered with no app behind it')
  } finally { await plain.context.close() }
}

/** Closing pauses, a reload reads back without writing, and another account sees none of it. */
const walkRecovery = async ({ adminUrl, browser, createCommsFixtures, createPage, shots }) => {
  const copy = words()
  const { add, imp } = copy
  const fixture = clientImportFixture(createCommsFixtures, { total: 12 })
  const { context, page } = await createPage(browser, fixture, 390, 844)
  try {
    let dialog = await openAdd(page, adminUrl)
    await readFile(dialog)
    await dialog.getByRole('heading', { name: reviewTitle(copy, 12, 'clients.txt'), exact: true }).waitFor()
    await shot(page, shots, 'review-phone')
    const execution = page.waitForRequest((request) => request.url().endsWith('/execute-next-page'))
    await dialog.getByRole('button', { name: fill(add.review.add_other, { shown: '11' }), exact: true }).click()
    await execution
    await dialog.getByRole('button', { name: 'Close', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    await page.waitForTimeout(450)
    assert(executes(fixture).length === 1, 'Closing scheduled another authenticated page')
    const reference = page.url()
    assert(new URL(reference).searchParams.has('importId'), 'Closing lost the resumable reference')
    await page.reload({ waitUntil: 'domcontentloaded' })
    dialog = page.getByRole('dialog', { name: add.title, exact: true })
    await dialog.getByRole('heading', { name: add.adding.pausedTitle, exact: true }).waitFor()
    assert(executes(fixture).length === 1, 'Reload resumed writes without the person')
    fixture.refuseCancel(true)
    await dialog.getByRole('button', { name: add.adding.discard, exact: true }).click()
    await dialog.getByText(imp.errors.permission, { exact: true }).waitFor()
    assert(await dialog.getByRole('button', { name: imp.resume, exact: true }).isVisible(), 'A refused cancellation ended the import')
    await shot(page, shots, 'paused-phone')
    fixture.refuseCancel(false)
    await dialog.getByRole('button', { name: imp.resume, exact: true }).click()
    await dialog.getByRole('heading', { name: fill(add.done.title_other, { shown: '8' }), exact: true }).waitFor()
    await shot(page, shots, 'done-phone')
    const storage = await page.evaluate(() => `${JSON.stringify(localStorage)} ${JSON.stringify(sessionStorage)}`)
    assert(!storage.includes('Person 2') && !storage.includes('p2@example.com'), 'Staged people were persisted')

    // The reference outlives the dialog only for its owner.
    await page.getByRole('button', { name: 'Close', exact: true }).click()
    await page.getByRole('button', { name: 'Back to Clients', exact: true }).click()
    await page.waitForURL((url) => url.pathname === '/comms')
    await page.locator('nav.mobile-tabbar').getByRole('button', { name: 'Channels', exact: true }).click()
    await page.waitForURL((url) => url.pathname === '/channels')
    await page.getByRole('button', { name: 'Account menu', exact: true }).click()
    await page.getByRole('button', { name: 'Switch to other@example.com', exact: true }).click()
    await page.waitForURL((url) => url.pathname === '/channels')
    await page.goto(reference, { waitUntil: 'domcontentloaded' })
    dialog = page.getByRole('dialog', { name: add.title, exact: true })
    await dialog.getByText(imp.errors.unavailable, { exact: true }).waitFor()
    assert(await dialog.getByText('Person 2', { exact: true }).count() === 0, 'Another account saw the staged people')
    assert(executes(fixture).length === 3, 'An account switch scheduled the old import’s work')
    await shot(page, shots, 'other-account-phone')
  } finally { await context.close() }

  // Losing the right to the source takes its people off the screen.
  const revoked = clientImportFixture(createCommsFixtures)
  const screen = await createPage(browser, revoked, 1440, 900)
  try {
    const dialog = await openAdd(screen.page, adminUrl)
    await readFile(dialog)
    await dialog.getByRole('checkbox', { name: 'Person 2', exact: true }).waitFor()
    revoked.revokeSource()
    await dialog.getByRole('button', { name: fill(add.review.add_other, { shown: '7' }), exact: true }).click()
    await dialog.getByText(imp.errors.sourceAccess, { exact: true }).waitFor()
    assert(await dialog.getByText('Person 2', { exact: true }).count() === 0, 'Revocation left the people on screen')
    assert(executes(revoked).length === 0, 'Revocation scheduled writes')
  } finally { await screen.context.close() }
}

/** The menu's plus, over the screen the person is on, and the lists it makes. */
const walkMenu = async ({ adminUrl, browser, createCommsFixtures, createPage, shots }) => {
  const copy = words()
  const { add, lists, menu } = copy
  const fixture = clientImportFixture(createCommsFixtures)
  const { context, page } = await createPage(browser, fixture, 1440, 900)
  try {
    await page.goto(`${adminUrl}/comms/inbox`, { waitUntil: 'domcontentloaded' })
    const nav = page.getByRole('navigation', { name: 'Clients' })
    const plus = nav.getByRole('button', { name: menu.contactsMenu, exact: true })
    const before = page.url()
    await plus.click()
    await shot(page, shots, 'plus-menu')
    await page.getByRole('menuitem', { name: menu.addContacts, exact: true }).click()
    let dialog = page.getByRole('dialog', { name: add.title, exact: true })
    await dialog.getByRole('tab', { name: add.ways.hand, exact: true }).waitFor()
    assert(page.url() === before, 'The Contacts plus left the current screen')
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
    assert(page.url() === before, 'Dismissing Add contacts left the current screen')

    // An import belongs to the Contacts page, whose address keeps it: it carries on there.
    await plus.click()
    await page.getByRole('menuitem', { name: menu.addContacts, exact: true }).click()
    await readFile(page.getByRole('dialog', { name: add.title, exact: true }))
    await page.waitForURL((url) => url.pathname === '/comms/customers' && url.searchParams.has('importId'))
    dialog = page.getByRole('dialog', { name: add.title, exact: true })
    await dialog.getByRole('heading', { name: reviewTitle(copy, 8, 'clients.txt'), exact: true }).waitFor()
    assert(await page.getByRole('dialog').count() === 1, 'Two dialogs held the one import')
    // Closing before anything was added erases what was read.
    const erased = page.waitForRequest((request) => request.url().endsWith('/cancel'))
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
    await erased
    assert(!new URL(page.url()).searchParams.has('importId'), 'A discarded import stayed in the address')

    // A new list is opened once made, and says what to do with it.
    await plus.click()
    await page.getByRole('menuitem', { name: menu.newList, exact: true }).click()
    const naming = page.getByRole('dialog', { name: lists.new.title, exact: true })
    await field(naming, lists.new.name).fill('Trade fair 2026')
    await shot(page, shots, 'new-list')
    await naming.getByRole('button', { name: lists.new.submit, exact: true }).click()
    await page.getByRole('heading', { name: 'Trade fair 2026', exact: true }).waitFor()
    const made = fixture.lists.find((row) => row.name === 'Trade fair 2026')
    assert(new URL(page.url()).searchParams.get('list') === made.id, 'A new list was not opened')
    await page.getByText(lists.empty, { exact: true }).waitFor()
    await shot(page, shots, 'list-empty')
    await page.getByRole('main').getByRole('button', { name: fill(lists.addTo, { list: 'Trade fair 2026' }), exact: true }).click()
    dialog = page.getByRole('dialog', { name: add.title, exact: true })
    assert(await field(dialog, add.list.label).inputValue() === made.id, 'Adding from a list did not choose that list')
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })

    // A name the team already uses is refused where it can still be changed.
    await plus.click()
    await page.getByRole('menuitem', { name: menu.newList, exact: true }).click()
    await field(naming, lists.new.name).fill('trade FAIR 2026')
    await naming.getByText(fill(lists.new.taken, { name: 'trade FAIR 2026' }), { exact: true }).waitFor()
    assert(await naming.getByRole('button', { name: lists.new.submit, exact: true }).isDisabled(), 'A taken name could be submitted')
    await page.keyboard.press('Escape')

    // The list is renamed where its name stands: press it, type, Enter.
    await page.getByRole('heading', { name: 'Trade fair 2026', exact: true }).getByRole('button').click()
    const renaming = page.getByRole('textbox', { name: lists.rename.label, exact: true })
    await renaming.fill('Trade fair 2027')
    await shot(page, shots, 'rename-list')
    await renaming.press('Enter')
    await page.getByRole('heading', { name: 'Trade fair 2027', exact: true }).waitFor()
    await nav.getByRole('link', { name: /Trade fair 2027/ }).waitFor()
    assert(fixture.lists[0]?.name === 'Trade fair 2027', 'The new name was not written')
    const rowMenu = (name) => nav.getByRole('button', { name: fill(menu.listMenu, { name }), exact: true })
    await rowMenu('Trade fair 2027').click()
    await page.getByRole('menuitem', { name: menu.deleteList, exact: true }).click()
    const confirm = page.getByRole('dialog', { name: fill(lists.delete.title, { name: 'Trade fair 2027' }), exact: true })
    await confirm.getByText(lists.delete.body, { exact: true }).waitFor()
    await shot(page, shots, 'delete-list')
    await confirm.getByRole('button', { name: lists.delete.confirm, exact: true }).click()
    await page.waitForURL((url) => !url.searchParams.has('list'))
    assert(fixture.lists.length === 0, 'Delete did not remove the list')
    assert(await nav.getByRole('link', { name: /Trade fair/ }).count() === 0, 'A deleted list stayed in the menu')

    // A list that is gone says so instead of an empty table — at People's older address, which saved links carry.
    await page.goto(`${adminUrl}/comms/customers?view=all&list=${made.id}`, { waitUntil: 'domcontentloaded' })
    await page.getByText(lists.gone, { exact: true }).waitFor()
  } finally { await context.close() }
}

export const walkClientImport = async (input) => {
  await walkFile(input)
  await walkColumnsWidths(input)
  await walkText(input)
  await walkSources(input)
  await walkRecovery(input)
  await walkMenu(input)
  await walkImportEdges(input)
  const { adminUrl, browser, createCommsFixtures, createPage, shots } = input
  for (const locale of ['cs', 'de', 'en-GB', 'en-US', 'es', 'fr', 'it']) {
    for (const width of [390, 1440]) {
      const fixture = clientImportFixture(createCommsFixtures)
      const screen = await createPage(browser, fixture, width, 900)
      const copy = words(locale)
      try {
        await screen.context.addInitScript((language) => localStorage.setItem('nessie.language', language), locale)
        const dialog = await openAdd(screen.page, adminUrl, copy)
        await readFile(dialog, copy)
        const add = dialog.getByRole('button', { name: fill(copy.add.review.add_other, { shown: '7' }), exact: true })
        await add.waitFor()
        const box = await dialog.boundingBox()
        assert(box.x >= 0 && box.x + box.width <= width + 1, `${locale} ${width}px: the dialog escapes the viewport`)
        assert(await add.isVisible(), `${locale} ${width}px: the translated button to add is unreachable`)
        await shot(screen.page, shots, `${locale}-${width}-review`)
      } finally { await screen.context.close() }
    }
  }
  process.stdout.write('Add contacts passed: file, columns at two widths, text, sources, recovery, lists and 7 locales.\n')
}

/** The isolated desktop/mobile sheet and list validation journeys used for paired captures. */
export const walkClientImportValidation = walkColumnsWidths
