import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

/**
 * The Access column of the Computers list for computers the reader
 * administers: who can use each one, in words that are true ("Only you",
 * "You and 2 people", "Everyone in Product"), as a menu with Just me,
 * Everyone in Product and Manage people…. Pins, at 390, a narrow 1280 and
 * 1600 px: the summaries, the menu's choices and what each writes through the
 * sharing route, that nothing pressed opens the row, the pending state across
 * both responsive copies, a refusal and its retry, the keyboard, Manage
 * people… landing on the People tab, a failed read and the selected team.
 */

const teamId = 'bbbbbbbb-0000-4000-8000-000000000001'
const otherTeamId = 'bbbbbbbb-0000-4000-8000-000000000002'
const me = 'aaaaaaaa-0000-4000-8000-000000000099'
const marek = 'aaaaaaaa-0000-4000-8000-000000000001'
const jana = 'aaaaaaaa-0000-4000-8000-000000000002'
const tom = 'aaaaaaaa-0000-4000-8000-000000000003'
// Current team roster returned by the sharing read. Membership and display
// identity are separate facts; the actor's profile name may be unavailable.
const livePeople = [
  { userId: me, name: null },
  { userId: jana, name: 'Jana Dvořáková' },
  { userId: tom, name: 'Tom Hale' },
  { userId: marek, name: 'Marek Novák' },
]
const output = resolve(REPO_ROOT, 'e2e/screenshots/computer-access')
const fixture = `${ADMIN_URL}/e2e/computers-home/index.html?state=some&sharing=1`

// What the sharing read answers for each computer. The owner is listed among
// the people with Admin, as the server lists them.
const initialGrants = () => new Map([
  ['studio-mac', { everyone: false, owner: me, people: [
    { userId: me, name: null, role: 'admin' },
    { userId: jana, name: 'Jana Dvořáková', role: 'use' },
    { userId: tom, name: 'Tom Hale', role: 'use' },
  ], projects: [] }],
  ['thinkpad', { everyone: true, owner: me, people: [{ userId: me, name: null, role: 'admin' }],
    projects: [{ projectId: 'dddddddd-0000-4000-8000-000000000001', name: 'Website relaunch', nameRedacted: false }] }],
  ['marek-pc', { everyone: false, owner: marek, people: [
    { userId: marek, name: 'Marek Novák', role: 'admin' },
    { userId: me, name: null, role: 'admin' },
  ], projects: [] }],
])

await assertFreshServersAvailable()
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })
  for (const scenario of [
    { name: 'phone', width: 390 },
    { name: 'narrow-desktop', width: 1280, sidebar: true },
    { name: 'wide-desktop', width: 1600 },
  ]) {
    const context = await browser.newContext({ hasTouch: scenario.width === 390,
      locale: 'en-GB', viewport: { height: 900, width: scenario.width } })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    const sharingResponses = []
    page.on('response', (response) => {
      if (new URL(response.url()).pathname.endsWith('/sharing')) {
        sharingResponses.push({ status: response.status(), url: response.url() })
      }
    })
    page.on('requestfailed', (request) => {
      if (new URL(request.url()).pathname.endsWith('/sharing')) {
        sharingResponses.push({ failure: request.failure()?.errorText, url: request.url() })
      }
    })
    const grants = initialGrants()
    const writes = []
    const sharingReads = []
    let failRead = false
    let failWrite = false
    let releaseWrite
    let heldWrite
    await page.route('**/api/executors/*/sharing*', async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      const id = url.pathname.split('/')[3]
      sharingReads.push({ id, method: request.method(), teamId: url.searchParams.get('teamId') })
      const grant = grants.get(id)
      if (!grant) {
        await route.fulfill({ status: 403, json: { error: { code: 'EXECUTOR_ACCESS_DENIED', message: 'Denied' } } })
        return
      }
      if (request.method() === 'PUT') {
        const body = request.postDataJSON()
        writes.push({ id, ...body })
        if (heldWrite) await heldWrite
        if (failWrite) {
          await route.fulfill({ status: 500, json: { error: { code: 'SHARING_FAILED', message: 'Failed' } } })
          return
        }
        const { change } = body
        if (change.kind === 'team') grant.everyone = change.enabled
        else if (change.kind === 'person') {
          assert.notEqual(change.userId, grant.owner, 'the owner is never removed')
          grant.people = grant.people.filter((person) => person.userId !== change.userId)
        } else grant.projects = grant.projects.filter((project) => project.projectId !== change.projectId)
        await route.fulfill({ json: { data: { updated: true } } })
        return
      }
      if (failRead && id === 'studio-mac') {
        await route.fulfill({ status: 500, json: { error: { code: 'SHARING_UNAVAILABLE', message: 'Failed' } } })
        return
      }
      await route.fulfill({ json: { data: {
        executorId: 'cccccccc-0000-4000-8000-000000000001', teamId: url.searchParams.get('teamId'),
        ownerUserId: grant.owner, everyone: grant.everyone, people: grant.people, projects: grant.projects,
        availablePeople: livePeople, availableProjects: [],
      } } })
    })
    const url = `${fixture}&help=${scenario.width === 390 ? '0' : '1'}` + (scenario.sidebar ? '&sidebar=wide' : '')
    await page.goto(url, { timeout: 300_000 })

    // The column's control, in whichever responsive copy is on screen.
    const control = (name) => page.getByRole('button', { name: new RegExp(`^Who can use ${name}: `) })
      .filter({ visible: true })
    const summary = async (name) => {
      const target = control(name)
      if (await target.count() === 0) {
        const seen = await page.locator('[data-testid="computer-access-button"]').evaluateAll((nodes) =>
          nodes.map((node) => node.getAttribute('aria-label')))
        const rows = await page.locator('tr').evaluateAll((nodes) => nodes.map((node) => node.innerText))
        await page.screenshot({ animations: 'disabled', path: resolve(output, `${scenario.name}-missing-access.png`) })
        throw new Error(`No visible access control for ${name}; rendered controls: ${JSON.stringify(seen)}; `
          + `rows: ${JSON.stringify(rows)}; sharing requests: ${JSON.stringify(sharingReads)}; `
          + `sharing responses: ${JSON.stringify(sharingResponses)}; page errors: ${JSON.stringify(errors)}`)
      }
      return (await target.getAttribute('aria-label')).split(': ')[1]
    }
    const allSay = (name, words) => page.waitForFunction(({ label, expected }) => {
      const controls = [...document.querySelectorAll('[data-testid="computer-access-button"]')]
        .filter((node) => node.getAttribute('aria-label')?.startsWith(`Who can use ${label}: `))
      return controls.length > 0 && controls.every((node) => node.textContent === expected)
    }, { label: name, expected: words }).catch(async (error) => {
      const seen = await page.evaluate(() => [...document.querySelectorAll('[data-testid="computer-access-button"]')]
        .map((node) => [node.getAttribute('aria-label'), node.textContent]))
      const text = await page.locator('main').innerText()
      throw new Error(`${error.message}\nexpected ${name}: ${words}; saw ${JSON.stringify(seen)}\n${text.slice(0, 1500)}`)
    })
    const menu = page.getByRole('menu')
    const choose = async (name, item) => {
      await control(name).click()
      await menu.waitFor()
      await menu.getByRole(item === 'Manage people…' ? 'menuitem' : 'menuitemradio', { name: item, exact: true }).click()
      await menu.waitFor({ state: 'detached' })
    }

    await control('Studio Mac').waitFor()
    assert.equal(await summary('Studio Mac'), 'You and 2 people', 'two named people, the owner not counted')
    assert.equal(await summary('Ondrej’s ThinkPad'), 'Everyone in Product', 'the whole team, whatever else is named')
    assert.equal(await summary('Marek’s PC'), 'You and 1 person', 'a named administrator counts the owner')
    assert.equal(await control('Build server').count(), 0, 'use access does not grant a control')
    assert.equal(await page.getByText('Everyone in Product', { exact: true }).filter({ visible: true }).count(), 2,
      'ThinkPad\'s control and the build server\'s plain words')

    // The menu: Just me and Everyone in Product say which is true; neither is, here.
    await control('Studio Mac').click()
    await menu.waitFor()
    const items = await menu.locator('[role^="menuitem"]').evaluateAll((nodes) => nodes.map((node) => [
      node.getAttribute('role'), node.textContent.trim(), node.getAttribute('aria-checked'),
    ]))
    assert.deepEqual(items, [
      ['menuitemradio', 'Just me', 'false'],
      ['menuitemradio', 'Everyone in Product', 'false'],
      ['menuitem', 'Manage people…', null],
    ])
    await page.screenshot({ animations: 'disabled', path: resolve(output, `${scenario.name}-menu.png`) })
    await page.keyboard.press('Escape')
    await menu.waitFor({ state: 'detached' })
    assert.equal(await page.evaluate(() => window.openedComputer), undefined, 'opening the menu never opens the row')

    await choose('Studio Mac', 'Everyone in Product')
    await allSay('Studio Mac', 'Everyone in Product')
    assert.deepEqual(writes.at(-1), { id: 'studio-mac', teamId, change: { kind: 'team', enabled: true } })

    // Just me takes the team and every named person off, never the owner.
    await choose('Studio Mac', 'Just me')
    await allSay('Studio Mac', 'Only you')
    assert.deepEqual(writes.slice(-3).map((write) => write.change), [
      { kind: 'team', enabled: false },
      { kind: 'person', role: null, userId: jana },
      { kind: 'person', role: null, userId: tom },
    ])
    assert.equal(await page.evaluate(() => window.openedComputer), undefined, 'changing access never opens the row')
    await page.screenshot({ animations: 'disabled', path: resolve(output, `${scenario.name}.png`) })

    // A delegated administrator is not offered Just me: it is the owner's.
    await control('Marek’s PC').click()
    await menu.waitFor()
    assert.equal(await menu.getByRole('menuitemradio', { name: 'Just me' }).count(), 0)
    await page.keyboard.press('Escape')
    await menu.waitFor({ state: 'detached' })

    // A save remains pending across the narrow/wide responsive copies.
    heldWrite = new Promise((resolveWrite) => { releaseWrite = resolveWrite })
    failWrite = true
    await choose('Studio Mac', 'Everyone in Product')
    await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="computer-access-button"]')]
      .filter((node) => node.getAttribute('aria-label')?.startsWith('Who can use Studio Mac: '))
      .every((node) => node.disabled))
    await page.setViewportSize({ width: scenario.width === 390 ? 1600 : 390, height: 900 })
    if (scenario.width !== 390) await page.getByRole('button', { name: 'Hide help', exact: true }).click()
    assert.equal(await control('Studio Mac').isDisabled(), true)
    releaseWrite()
    heldWrite = undefined
    await page.getByRole('alert').getByText('Access could not be saved. Try again.', { exact: true })
      .filter({ visible: true }).waitFor()
    assert.equal(await summary('Studio Mac'), 'Only you', 'a refusal keeps what was saved')
    failWrite = false

    // The keyboard: Enter opens the menu on its first choice; Down, Enter picks the team.
    await control('Studio Mac').focus()
    await page.keyboard.press('Enter')
    await menu.waitFor()
    // Focus lands on the first choice once the menu has opened.
    await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'menuitemradio')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await allSay('Studio Mac', 'Everyone in Product')
    assert.equal(await page.getByRole('alert').count(), 0, 'a retry clears the refusal in both responsive copies')
    await page.setViewportSize({ width: scenario.width, height: 900 })
    if (scenario.width !== 390) await page.getByRole('button', { name: 'Show help', exact: true }).click()
    const bounds = await control('Studio Mac').boundingBox()
    assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= scenario.width, 'the control fits the pane')

    // Manage people… is the computer's People tab, not the row's page.
    await choose('Studio Mac', 'Manage people…')
    await page.waitForURL((address) => address.pathname === '/admin/computers/studio-mac'
      && address.searchParams.get('tab') === 'people')
    assert.equal(await page.evaluate(() => window.openedComputer), undefined)

    // A failed read offers a real retry, and a team change reads its own state.
    failRead = true
    await page.goto(url, { timeout: 300_000 })
    await page.getByText('Access could not be loaded.', { exact: true }).filter({ visible: true }).waitFor()
    failRead = false
    await page.getByRole('button', { name: 'Try again', exact: true }).filter({ visible: true }).click()
    await allSay('Studio Mac', 'Everyone in Product')
    grants.get('studio-mac').everyone = false
    await page.goto(`${url}&team=other`)
    await allSay('Studio Mac', 'Only you')
    await choose('Studio Mac', 'Everyone in Product')
    await allSay('Studio Mac', 'Everyone in Product')
    assert.equal(writes.at(-1).teamId, otherTeamId, 'the change names only the selected team')
    assert.deepEqual(errors, [])
    await context.close()
    console.log(`PASS ${scenario.name}: summaries, menu writes, permissions, refusal, pending state, keyboard, People tab and team scope`)
  }
} finally {
  await browser.close()
  await stopProcess(admin)
}
