import assert from 'node:assert/strict'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createSidebarMenuFixtures, ids, reorderMailboxes } from './fixtures.mjs'

const server = await startAdmin()
const browser = await launchBrowser()
try {
  const fixtures = createSidebarMenuFixtures({
    mailboxes: reorderMailboxes, session: me => ({ ...me, user: { ...me.user, superAdmin: true },
      memberships: [{ organizationId: ids.org, organizationName: 'Example Studio', projects: [{
        projectId: ids.delivery,
        teams: [{ teamId: ids.billingTeam, teamName: 'Billing' }, { teamId: ids.team, teamName: 'Product' }],
      }] }],
    }),
  })
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, locale: 'en-GB' })
  page.setDefaultNavigationTimeout(180_000)
  const picture = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aB9sAAAAASUVORK5CYII='
  const otherAccount = { ...fixtures.me(), slot: ids.maya,
    user: { ...fixtures.me().user, id: ids.maya, email: 'work@example.test' } }
  let otherSlotRefreshes = 0
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/auth/accounts') return route.fulfill({ json: { data: { accounts: [otherAccount] } } })
    if (path === '/api/auth/refresh' && route.request().headers()['x-nessie-account-slot'] === ids.maya) {
      otherSlotRefreshes++
      return route.fulfill({ status: 401, json: { error: 'The fixture sign-in has ended' } })
    }
    if (path === '/api/v1/identity/teams/' + ids.billingTeam + '/avatar') {
      assert.ok(route.request().headers().authorization)
      return route.fulfill({ contentType: 'image/png', body: Buffer.from(picture, 'base64') })
    }
    return fixtures.respond(route)
  })
  await page.addInitScript(() => {
    localStorage.setItem('nessie.admin.token', 'sidebar-menus-fixture')
    const formFactor = innerWidth > innerHeight ? 'large-phone-landscape' : 'phone'
    window.__nessieNativeShell = { formFactor, platform: 'ios', teamPicker: 1, menuColumns: 1, chatPreview: 2, chatApiOrigin: location.origin }
    if (sessionStorage.getItem('interface-fixture-admitted')) window.__nessieNativeChatEpoch = 1
    window.__nessieTeamPickerEpoch = 7
    const columns = new Map()
    window.testColumns = columns
    window.ReactNativeWebView = { postMessage: raw => {
      const message = JSON.parse(raw)
      if (message.type === 'nessie:transient-menu') window.testTransientMenu = message
      if (message.type === 'nessie:team-picker') window.testPicker = message.picker ? message : null
      if (message.type === 'nessie:chat-preview') {
        if (message.destination) window.testDestination = message.destination
        if (message.token) window.testChat = { owner: message.owner, key: message.routeKey, path: message.path }
      }
      if (message.type !== 'nessie:menu-column') return
      if (message.retire) columns.delete(message.owner)
      else columns.set(message.owner, message)
    } }
  })
  const issues = []
  page.on('pageerror', error => issues.push(error.message))
  page.on('requestfailed', req => { if (req.resourceType() === 'script') issues.push(new URL(req.url()).pathname) })
  const waitColumn = async (id, title) => {
    try {
      const result = await page.waitForFunction(([id, title]) => [...window.testColumns.values()]
        .find(({ model }) => model.id === id && model.entries.some(entry => entry.title === title)), [id, title])
      return await result.jsonValue()
    } catch (error) {
      console.error(id, await page.locator('h1').allTextContents(), issues,
        await page.locator('[data-sidebar-menu]').evaluateAll(nodes => nodes.map(node => ({
          section: node.dataset.sidebarMenu, bounds: node.getBoundingClientRect().toJSON(),
          titles: [...node.querySelectorAll('[data-menu-label]')].slice(0, 12).map(row => row.dataset.menuLabel),
        }))))
      throw error
    }
  }
  const send = (name, detail) => page.evaluate(([name, detail]) =>
    window.dispatchEvent(new CustomEvent('nessie:' + name, { detail })), [name, detail])
  const inspect = () => page.evaluate(async () => (await import('/e2e/sidebar-menus/inspect.ts')).inspectMenu())
  const verifyMailboxMoves = async () => {
    const waitMailboxOrder = async (titles) => {
      const ready = await page.waitForFunction(expected => [...window.testColumns.values()].find(({ model }) => {
        const rows = model.entries.filter(entry => entry.reorder?.actions.length)
        return model.id === 'clients' && rows.length === expected.length
          && rows.every((entry, index) => entry.title === expected[index])
      }), titles)
      return ready.jsonValue()
    }
    const initial = await waitMailboxOrder(['Archive mailbox', 'Personal mailbox', 'Receipts mailbox'])
    const [archive, personal, receipts] = initial.model.entries.filter(entry => entry.reorder?.actions.length)
    assert.equal(receipts.reorder.label, 'Move Receipts mailbox')
    assert.equal(receipts.reorder.position, 'Receipts mailbox, position 3 of 3.')
    assert.deepEqual(archive.reorder.actions, [{ label: 'Move down', target: personal.id }])
    assert.deepEqual(receipts.reorder.actions, [{ label: 'Move up', target: personal.id }])
    await send('menu-presented', { owner: initial.owner, epoch: initial.epoch, revision: initial.revision })
    const order = ['Archive mailbox', 'Receipts mailbox', 'Personal mailbox']
    await send('menu-command', {
      owner: initial.owner, epoch: initial.epoch, revision: initial.revision,
      id: receipts.id, to: receipts.reorder.actions[0].target,
    })
    const moved = await waitMailboxOrder(order)
    assert.notEqual(moved.revision, initial.revision)
    const stored = await page.evaluate(() => Object.keys(localStorage)
      .filter(key => key.endsWith(':clients.mailbox-order')).map(key => JSON.parse(localStorage.getItem(key))))
    assert.deepEqual(stored, [['mailbox:gmail:archive', 'mailbox:gmail:receipts', 'mailbox:gmail:personal']])
    await page.reload({ waitUntil: 'domcontentloaded' })
    const reloaded = await waitMailboxOrder(order)
    assert.notEqual(reloaded.owner, initial.owner)
    await page.locator('[data-sidebar-menu="clients"] [data-menu-label="Receipts mailbox"]').evaluate(async row => {
      row.scrollIntoView({ block: 'center' })
      await new Promise(resolve => requestAnimationFrame(resolve))
    })
    const agentMove = await page.evaluate(async () => (await import('/e2e/sidebar-menus/inspect.ts'))
      .moveMailbox('Personal mailbox', 'Receipts mailbox'))
    assert.equal(agentMove.status, 'dispatched')
    assert.equal(agentMove.value.status, 'dispatched')
    await waitMailboxOrder(['Archive mailbox', 'Personal mailbox', 'Receipts mailbox'])
    const reset = await page.evaluate(() => Object.keys(localStorage)
      .filter(key => key.endsWith(':clients.mailbox-order')).map(key => JSON.parse(localStorage.getItem(key))))
    assert.deepEqual(reset, [['mailbox:gmail:archive', 'mailbox:gmail:personal', 'mailbox:gmail:receipts']])
    console.log('Clients mailbox order changed through native and page tools and persisted across reload')
  }
  await page.goto(ADMIN_URL + '/channels', { waitUntil: 'domcontentloaded' })
  await page.locator('[data-menu-label="Watercooler"]').first().waitFor({ state: 'visible' })
  assert.equal(await page.evaluate(() => window.testColumns.size), 0)
  await page.evaluate(() => {
    sessionStorage.setItem('interface-fixture-admitted', '1')
    window.__nessieNativeChatEpoch = 1
    window.dispatchEvent(new Event('nessie:native-chat-ready'))
  })
  await page.waitForFunction(() => typeof window.__nessieToggleTeamMenu === 'function')
  const openPicker = async () => {
    await page.evaluate(() => window.__nessieToggleTeamMenu())
    const directory = await page.waitForFunction(() =>
      window.testPicker?.picker?.teams.length === 4 && window.testPicker)
    return directory.jsonValue()
  }
  const choose = (picker, id, overrides = {}) => send('team-picker-command', {
    owner: picker.owner, epoch: picker.epoch, revision: picker.revision, id, ...overrides,
  })
  const firstPicker = await openPicker()
  assert.deepEqual(firstPicker.picker.teams.map(row => [row.title, row.selected]),
    [['Product', true], ['Billing', false], ['Billing', false], ['Product', false]])
  assert.match(firstPicker.picker.teams[3].detail, /work@example\.test/)
  assert.notEqual(firstPicker.picker.teams[0].id, firstPicker.picker.teams[3].id)
  const expectedPicture = await page.evaluate(async (src) => {
    const img = new Image()
    img.src = 'data:image/png;base64,' + src
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = img.naturalWidth
    canvas.height = img.naturalHeight
    canvas.getContext('2d').drawImage(img, 0, 0)
    return canvas.toDataURL('image/png')
  }, picture)
  await page.waitForFunction(expected => window.testPicker?.picker.teams[1].image === expected,
    expectedPicture)
  assert.equal(await page.getByRole('menu', { name: 'Teams' }).count(), 0)
  await choose(firstPicker, 'close')
  await page.waitForFunction(() => window.testPicker === null)
  const secondPicker = await openPicker()
  const selectedId = secondPicker.picker.teams[0].id
  await choose(firstPicker, selectedId)
  await choose(secondPicker, selectedId, { epoch: -1 })
  await choose(secondPicker, selectedId, { revision: 0 })
  await choose(secondPicker, 'unknown-team')
  assert.equal(await page.evaluate(() => window.testPicker?.owner), secondPicker.owner)
  await choose(await page.evaluate(() => window.testPicker), selectedId)
  await page.waitForFunction(() => window.testPicker === null)
  const accountPicker = await openPicker()
  const otherProduct = accountPicker.picker.teams.find(row => row.title === 'Product' && row.id !== selectedId)
  await page.waitForFunction(expected => window.testPicker?.picker.teams[1].image === expected,
    expectedPicture)
  await page.evaluate(id => {
    const { owner, epoch, revision } = window.testPicker
    window.dispatchEvent(new CustomEvent('nessie:team-picker-command', { detail: { owner, epoch, revision, id } }))
  }, otherProduct.id)
  try {
    await page.waitForFunction(() => window.testPicker?.picker.error?.includes('work@example.test'))
  } catch (error) {
    console.error('Cross-account selection', { otherSlotRefreshes }, await page.evaluate(() => ({
      path: location.pathname, error: window.testPicker?.picker.error, open: Boolean(window.testPicker),
      rows: window.testPicker?.picker.teams.map(row => row.title), text: document.body.innerText.slice(-350),
    })))
    throw error
  }
  assert.equal(otherSlotRefreshes, 1)
  await choose(await page.evaluate(() => window.testPicker), 'close')
  await page.waitForFunction(() => window.testPicker === null)
  console.log('Team picker rejected stale selections and sent the duplicate team to its own account slot')
  await page.evaluate(() => window.__nessieToggleAccountMenu())
  await page.waitForFunction(() => window.testTransientMenu?.nativePicker === true
    && window.testChat?.path === '/account-menu')
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('nessie:native-chat-navigation', {
    detail: { owner: window.testChat.owner, id: 'present-account-web', value: '' },
  })))
  await page.getByRole('link', { name: 'Your settings', exact: true }).waitFor()
  await page.waitForFunction(() => window.testTransientMenu?.active === true && !window.testTransientMenu.nativePicker)
  await page.evaluate(() => window.__nessieToggleAccountMenu())
  await page.waitForFunction(() => window.testTransientMenu?.active === false)
  const channels = await waitColumn('channels', 'Watercooler')
  const observation = await inspect()
  assert.equal(observation.status, 'dispatched')
  assert.ok(observation.value.entries.some(entry => entry.title === 'Watercooler'))
  const header = channels.model.entries.find(entry => entry.title === 'Starred')
  const toggle = header.commands.find(cmd => cmd.role === 'disclosure')
  const action = { owner: channels.owner, epoch: channels.epoch, revision: channels.revision, id: toggle.id }
  const nav = page.locator('[data-sidebar-menu="channels"] > nav')
  const starred = nav.locator('[data-menu-label="Starred"]')
  assert.equal(await starred.locator('[data-menu-part="label"]').first()
    .evaluate(label => getComputedStyle(label).textTransform), 'uppercase')
  assert.equal(header.title, 'Starred')
  await send('menu-command', action)
  assert.equal(await starred.getAttribute('data-menu-expanded'), 'true')
  await send('menu-presented', action)
  await page.waitForFunction(() => {
    const nav = document.querySelector('[data-sidebar-menu="channels"] > nav')
    return nav?.inert && nav.getAttribute('aria-hidden') === 'true'
  })
  assert.equal(await nav.evaluate(nav => {
    nav.querySelector('button')?.focus()
    return nav.contains(document.activeElement)
  }), false)
  assert.equal((await inspect()).status, 'unsupported')
  await send('menu-command', action)
  const collapsed = await page.waitForFunction(() => [...window.testColumns.values()]
    .find(m => m.model.entries.some(e => e.title === 'Starred' && e.expanded === false)))
  const next = await collapsed.jsonValue()
  await send('menu-command', action)
  assert.equal(await starred.getAttribute('data-menu-expanded'), 'false')
  await send('menu-presented', { ...action, revision: next.revision })
  await send('menu-command', { ...action, revision: next.revision })
  await page.waitForFunction(() => document.querySelector('[data-menu-label="Starred"]')?.dataset.menuExpanded === 'true')
  const expanded = await waitColumn('channels', 'Watercooler')
  const rowMenu = expanded.model.entries.find(entry => entry.title === 'Watercooler' && entry.commands.some(cmd => cmd.role === 'menu'))
  assert.ok(rowMenu, 'The starred row exposes its mounted menu trigger')
  const menu = rowMenu.commands.find(cmd => cmd.role === 'menu')
  assert.ok(Array.isArray(menu.items) && menu.items.length > 0, 'Row menu serializes native MenuAction items')
  assert.ok(Array.isArray(rowMenu.context) && rowMenu.context.length > 0, 'Row exposes native long-press context actions')
  const toggleStarAction = menu.items.find(item => item.id.endsWith(':toggle-star'))
  assert.ok(toggleStarAction, 'Starred row menu includes native unstar action')
  await send('menu-presented', { owner: expanded.owner, epoch: expanded.epoch, revision: expanded.revision })
  await send('menu-command', { owner: expanded.owner, epoch: expanded.epoch, revision: expanded.revision, id: toggleStarAction.id })
  assert.equal(await page.locator('.sidebar-menu-popover').count(), 0)
  const unstarred = await page.waitForFunction(() => [...window.testColumns.values()]
    .find(({ model }) => model.id === 'channels'
      && model.entries.some(entry => entry.title === 'Watercooler' && entry.commands.some(cmd => cmd.role === 'star'))))
  const unstarredValue = await unstarred.jsonValue()
  const restarEntry = unstarredValue.model.entries.find(entry => entry.title === 'Watercooler' && entry.commands.some(cmd => cmd.role === 'star'))
  const starCommand = restarEntry.commands.find(cmd => cmd.role === 'star')
  assert.equal(starCommand.disabled, false, 'Unstarred row still allows native star command')
  await page.evaluate(owner => {
    const { model, epoch, revision } = window.testColumns.get(owner)
    const entry = model.entries.find(row => row.title === 'Watercooler' && row.commands.some(cmd => cmd.role === 'star'))
    const detail = { owner, epoch, revision, id: entry.commands.find(cmd => cmd.role === 'star').id }
    window.dispatchEvent(new CustomEvent('nessie:menu-presented', { detail }))
    window.dispatchEvent(new CustomEvent('nessie:menu-command', { detail }))
  }, unstarredValue.owner)
  const resumed = await (await page.waitForFunction(() => [...window.testColumns.values()]
    .find(({ model }) => model.id === 'channels'
      && model.entries.some(entry => entry.title === 'Watercooler' && entry.commands.some(cmd => cmd.role === 'menu'))))).jsonValue()
  await page.evaluate(async () => {
    const { holdNativeInterfaceForeground } = await import('/src/navigation/native-interface-foreground.ts')
    window.releaseFixtureForeground = holdNativeInterfaceForeground()
  })
  await page.waitForFunction(owner => !window.testColumns.has(owner), resumed.owner)
  assert.equal((await inspect()).status, 'unsupported')
  await page.evaluate(() => window.releaseFixtureForeground())
  await waitColumn('channels', 'Watercooler')
  for (const [id, path, title] of [
    ['projects', '/projects', 'Browse all projects'], ['clients', '/comms', 'Dashboard'],
    ['finance', '/finance', 'Finance'], ['dev', '/dev', 'Computer dashboard'],
    ['admin', '/admin', 'Agents'], ['settings', '/settings', 'Profile'],
    ['documents', '/knowledge-base?view=tree', 'My Documents'],
  ]) {
    if (id === 'documents') await page.setViewportSize({ width: 956, height: 440 })
    await page.goto(ADMIN_URL + path, { waitUntil: 'domcontentloaded' })
    const current = await waitColumn(id, title)
    assert.ok(current.model.entries.every(entry => typeof entry.id === 'string' && Array.isArray(entry.commands)))
    assert.ok(current.bounds.width > 0 && current.bounds.height > 0)
    assert.notEqual(current.owner, channels.owner)
    if (id === 'clients') await verifyMailboxMoves()
    console.log(id + ' published its catalogue')
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(ADMIN_URL + '/channels')
  const home = await waitColumn('channels', 'Watercooler')
  const root = await (await page.waitForFunction(() =>
    window.testDestination?.kind === 'menu' && window.testDestination)).jsonValue()
  assert.equal(root.key, home.routeKey)
  assert.equal(root.generation, home.generation)
  // Artwork can publish a newer revision between driver calls. Tap the row
  // from the currently displayed column, as the native presenter does.
  await page.evaluate(owner => {
    const { model, epoch, revision } = window.testColumns.get(owner)
    const room = model.entries.find(entry => entry.title === 'Watercooler')
    const detail = { owner, epoch, revision, id: room.commands.find(command => command.role === 'select').id }
    window.dispatchEvent(new CustomEvent('nessie:menu-presented', { detail }))
    window.dispatchEvent(new CustomEvent('nessie:menu-command', { detail }))
  }, home.owner)
  const admitted = await (await page.waitForFunction(() =>
    window.testDestination?.kind === 'chat' && window.testChat?.key === window.testDestination.key
    && { route: window.testDestination, chat: window.testChat })).jsonValue()
  assert.equal(admitted.route.address, admitted.chat.path)
  assert.equal(admitted.route.parent, '/channels')
  await send('native-chat-navigation', { owner: admitted.chat.owner, id: 'back', value: '' })
  const returned = await waitColumn('channels', 'Watercooler')
  assert.equal(await page.evaluate(() => window.testDestination.key), returned.routeKey)
  assert.notEqual(returned.owner, home.owner)
} finally {
  await browser.close()
  await stopProcess(server)
}
