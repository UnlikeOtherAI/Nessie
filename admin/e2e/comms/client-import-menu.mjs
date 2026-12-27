import { clientImportFixture } from './client-import-fixture.mjs'
import { assert, called, field, fill, readFile, reviewTitle, shot, words } from './client-import-steps.mjs'

/** The menu's plus, over the screen the person is on, and the lists it makes. */
export const walkMenu = async ({ adminUrl, browser, createCommsFixtures, createPage, shots }) => {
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
    assert(made && called(fixture, '/contact-lists/' + made.id, 'GET').length === 1,
      'Creating the list did not refresh its directory entry')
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
    assert(called(fixture, '/contact-lists/' + made.id, 'GET').length === 2, 'Rename did not refresh the list')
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

/** The same route can show two different lists while a rename is pending. */
export const walkListRenames = async ({ adminUrl, browser, createCommsFixtures, createPage, shots }) => {
  const { lists } = words()
  const fixture = clientImportFixture(createCommsFixtures)
  const guests = fixture.addList('Workshop guests', ['imported-1'])
  const staff = fixture.addList('Workshop staff')
  const { context, page } = await createPage(browser, fixture, 1440, 900)
  const nav = page.getByRole('navigation', { name: 'Clients', exact: true })
  const title = (name) => page.getByRole('heading', { name, exact: true })
  const input = page.getByRole('textbox', { name: lists.rename.label, exact: true })
  const rename = async (from, to, key) => {
    await title(from).getByRole('button').click()
    await input.fill(to)
    await input.press(key)
  }
  const writes = (list) => called(fixture, '/contact-lists/' + list.id, 'PATCH').map(call => call.body.name)
  let release
  const held = new Promise(resolve => { release = resolve })
  try {
    await page.goto(`${adminUrl}/comms/customers?view=people&list=${guests.id}`, { waitUntil: 'domcontentloaded' })
    await rename('Workshop guests', 'Discard this name', 'Escape')
    await title('Workshop guests').waitFor()
    assert(writes(guests).length === 0, 'Escape submitted a list name')

    fixture.refuseRename(true)
    await rename('Workshop guests', 'Guest list', 'Tab')
    const refusal = page.getByRole('alert').filter({ hasText: lists.rename.failed })
    await refusal.getByRole('button').waitFor()
    await title('Workshop guests').waitFor()
    await shot(page, shots, 'list-rename-refused')
    fixture.refuseRename(false)
    await nav.getByRole('link', { name: /Workshop staff/ }).click()
    await title('Workshop staff').waitFor()
    assert(await refusal.count() === 0, 'The first list’s Retry followed the person to another list')
    assert(writes(staff).length === 0, 'Changing lists submitted a name')

    // Edit twice without waiting for the first save. The second edit stays with
    // the staff list even if the first returns while the guests are on screen.
    await page.route('**/api/v1/comms/contact-lists/' + staff.id, async route => {
      if (route.request().method() === 'PATCH') await held
      await route.fallback()
    })
    const saving = page.waitForRequest(request =>
      request.method() === 'PATCH' && request.url().endsWith('/contact-lists/' + staff.id))
    await rename('Workshop staff', 'Team leads', 'Enter')
    await saving
    await rename('Team leads', 'Workshop leads', 'Tab')
    await title('Workshop leads').waitFor()
    await nav.getByRole('link', { name: /Workshop guests/ }).click()
    await title('Workshop guests').waitFor()
    release()
    await nav.getByRole('link', { name: /Workshop leads/ }).waitFor()
    await title('Workshop guests').waitFor()
    assert(writes(guests).length === 1 && writes(guests)[0] === 'Guest list', 'An edit targeted the wrong list')
    assert(writes(staff).join('|') === 'Team leads|Workshop leads', 'Staff edits did not save once each in order')
    assert(called(fixture, '/contact-lists/' + staff.id, 'GET').length === 2, 'Each staff update needs a row refresh')
    assert(fixture.members.get(guests.id)?.[0] === 'imported-1' && fixture.members.has(staff.id),
      'Refreshing a list changed membership')
    await shot(page, shots, 'list-rename-switched')
  } finally {
    release()
    await context.close()
  }
}
