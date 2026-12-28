import assert from 'node:assert/strict'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { createSidebarMenuFixtures, ids } from './fixtures.mjs'

// Watercooler and Research are already in preferences. Some older rooms
// are also in favorites after a second press from the conversation header.
export const verifyConversationStars = async (browser) => {
  for (const duplicate of [false, true]) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-GB' })
    const fixtures = createSidebarMenuFixtures({ groupDmWithAgent: true })
    const list = '/api/v1/messaging/favorites'
    const target = list + '/channel/' + ids.watercooler
    const favorite = (targetType, targetId) => ({ targetId, targetType, createdAt: new Date().toISOString() })
    let saved = duplicate ? [favorite('channel', ids.watercooler)] : []
    const writes = []
    await page.addInitScript(() => localStorage.setItem('nessie.admin.token', 'sidebar-menus-fixture'))
    await page.route('**/api/**', async route => {
      const { pathname } = new URL(route.request().url())
      if (pathname === list) return route.fulfill({ json: { data: saved } })
      if (pathname.startsWith(list + '/')) {
        const method = route.request().method()
        writes.push([method, pathname])
        const [type, id] = pathname.slice(list.length + 1).split('/')
        saved = saved.filter(item => item.targetType !== type || item.targetId !== id)
        if (method === 'PUT') saved.push(favorite(type, id))
        return route.fulfill({ json: { data: method === 'PUT' ? saved.at(-1) : { ok: true } } })
      }
      return fixtures.respond(route)
    })
    try {
      const action = name => page.getByRole('button', { name, exact: true, disabled: false })
        .and(page.locator('[data-page-header-action="favorite"]'))
      const remove = action('Remove from Starred')
      const add = action('Add to Starred')
      await page.goto(ADMIN_URL + '/channels/' + ids.watercooler)
      await remove.waitFor()
      if (!duplicate) {
        fixtures.failNextPatch()
        const rejected = page.waitForResponse(response =>
          response.url().endsWith('/api/auth/me/preferences') && response.status() === 500)
        await remove.click()
        await rejected
        await remove.waitFor()
        assert.deepEqual(writes, [])
        assert.equal(fixtures.preferences().starred.length, 2)
      }
      await remove.click()
      await add.waitFor()
      assert.deepEqual(fixtures.preferences().starred, [{ type: 'project', id: ids.research }])
      assert.deepEqual(writes, duplicate ? [['DELETE', target]] : [])
      await page.reload()
      await add.click()
      await remove.waitFor()
      assert.deepEqual(writes.at(-1), ['PUT', target])
      await remove.click()
      await add.waitFor()
      assert.deepEqual(writes.slice(-2), [['PUT', target], ['DELETE', target]])
      assert.deepEqual(fixtures.preferences().starred, [{ type: 'project', id: ids.research }])

      saved = [favorite('agent', ids.cto), favorite('channel', ids.jakubDm), favorite('agent', ids.designer)]
      if (duplicate) saved.push(favorite('user', ids.jakub))
      writes.length = 0
      await page.goto(ADMIN_URL + '/channels/' + ids.ctoDm)
      await remove.click()
      await add.waitFor()
      assert.deepEqual(writes, [['DELETE', list + '/agent/' + ids.cto]])
      await page.goto(ADMIN_URL + '/channels/' + ids.jakubDm)
      await remove.click()
      await add.waitFor()
      assert.deepEqual(writes.slice(1), [
        ...(duplicate ? [['DELETE', list + '/user/' + ids.jakub]] : []),
        ['DELETE', list + '/channel/' + ids.jakubDm],
      ])
      // The Designer is also in this group. The group has its own star.
      await page.goto(ADMIN_URL + '/channels/' + ids.agentGroupDm)
      await add.click()
      await remove.waitFor()
      assert.deepEqual(writes.at(-1), ['PUT', list + '/channel/' + ids.agentGroupDm])
      assert.deepEqual(saved.map(item => item.targetId), [ids.designer, ids.agentGroupDm])
    } finally {
      await page.close()
    }
  }
}
