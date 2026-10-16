import assert from 'node:assert/strict'
import { channels, installSpaces, installAutomations } from './fixture.mjs'

const go = (page, baseURL, path) => page.goto(`${baseURL}${path}`, { waitUntil: 'domcontentloaded' })
const next = owner => owner.getByRole('button', { name: 'Next page', exact: true })
const previous = owner => owner.getByRole('button', { name: 'Previous page', exact: true })
const screenshotOverflow = async page => assert.equal(await page.evaluate(() =>
  document.documentElement.scrollWidth > window.innerWidth + 1), false, 'owning page does not overflow sideways')

export const scenarios = [
  ...[false, true].map(composer => ({
    id: `perf-09-spaces-${composer ? 'composer' : 'page'}`, ticket: 'PERF-09', fixtureMode: 'mock-http',
    description: '237 eligible spaces remain reachable after one bounded first read', samples: 1, warmups: 0,
    prepare: ({ context }) => installSpaces(context, { composer }),
    run: async ({ page, baseURL, fixture }) => {
      await go(page, baseURL, composer ? `/comms/conversations/${fixture.conversationId}` : '/comms/saved-replies')
      if (composer) {
        await page.getByRole('textbox', { name: 'Reply', exact: true }).click()
        await page.getByRole('button', { name: 'Saved replies', exact: true }).click()
      }
      const owner = page.getByTestId('saved-reply-spaces')
      await owner.getByRole('combobox', { name: 'Replies space', exact: true }).waitFor()
      assert.equal(fixture.reads.length, 1, 'initial rendering never drains the space inventory')
      assert.equal(fixture.reads[0].teamOwnedOnly, 'true', 'server owns eligibility before paging')
      assert.equal(fixture.reads[0].limit, 25)
      const selected = owner.getByRole('combobox', { name: 'Replies space', exact: true })
      for (let pageNumber = 0; pageNumber < 9; pageNumber++) {
        await next(owner).click()
        const target = `Reply space ${String((pageNumber + 1) * 25 + 1).padStart(3, '0')}`
        await selected.locator('option').filter({ hasText: target }).waitFor({ state: 'attached' })
      }
      await selected.selectOption({ label: 'Reply space 237' })
      await page.getByText('Published answer 237', { exact: true }).waitFor()
      assert.equal(await selected.locator('option').count(), 12)
      for (const name of fixture.forbiddenNames) assert.equal(await page.getByText(name, { exact: true }).count(), 0)
      await previous(owner).click()
      await selected.locator('option').filter({ hasText: 'Reply space 201' }).waitFor({ state: 'attached' })
      if (!composer) {
        await page.goBack()
        await selected.locator('option').filter({ hasText: 'Reply space 226' }).waitFor({ state: 'attached' })
        await page.reload({ waitUntil: 'domcontentloaded' })
        await selected.locator('option').filter({ hasText: 'Reply space 226' }).waitFor({ state: 'attached' })
      }
      await screenshotOverflow(page)
      fixture.initialReadBudget = 1
    },
    finalize: ({ fixture, result }) => {
      assert.ok(fixture.reads.every(read => [10, 25, 50, 100].includes(read.limit)))
      result.assertions = { initialSpaceReads: fixture.initialReadBudget, authorizedSpace237Reachable: true,
        boundedSpaceRequests: fixture.reads.length, serverEligibilityRequested: true }
    },
  })),
  {
    id: 'perf-09-spaces-save-draft', ticket: 'PERF-09', fixtureMode: 'mock-http', samples: 1, warmups: 0,
    description: 'Save as reply reaches a writable space after pages containing only readonly spaces',
    prepare: ({ context }) => installSpaces(context, { composer: true, writableLast: true, emptyFirst: true }),
    run: async ({ page, baseURL, fixture }) => {
      await go(page, baseURL, `/comms/conversations/${fixture.conversationId}`)
      await page.locator('textarea.comms-compose-editor').fill('Fictional reviewed reply for the team.')
      await page.getByRole('button', { name: 'Saved replies', exact: true }).click()
      await page.getByRole('button', { name: 'Save what you wrote as a reply…', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: 'Save reply draft', exact: true })
      const owner = dialog.getByTestId('saved-reply-spaces')
      const selected = owner.getByRole('combobox', { name: 'Replies space', exact: true })
      await selected.waitFor()
      assert.equal(await selected.locator('option:not([value=""])').count(), 0,
        'a valid empty continuing page has no actual space options')
      assert.equal(await selected.locator('option[value=""]:disabled').count(), 1,
        'the existing empty placeholder remains unselectable')
      assert.equal(await next(owner).isEnabled(), true)
      assert.equal(await selected.locator('option:enabled').count(), 0)
      assert.equal(await dialog.getByRole('button', { name: 'Save draft', exact: true }).count(), 0)
      for (let pageNumber = 0; pageNumber < 9; pageNumber++) {
        await next(owner).click()
        const target = `Reply space ${String((pageNumber + 1) * 25 + 1).padStart(3, '0')}`
        await selected.locator('option').filter({ hasText: target }).waitFor({ state: 'attached' })
        if (pageNumber < 8) assert.equal(await selected.locator('option:enabled').count(), 0)
      }
      assert.equal(await selected.locator('option:enabled').count(), 1)
      assert.equal(await selected.inputValue(), fixture.spaces.at(-1).id)
      await dialog.getByRole('textbox', { name: 'Reply title*', exact: true }).fill('Reviewed team guidance')
      assert.equal(await dialog.getByRole('button', { name: 'Save draft', exact: true }).isEnabled(), true)
      for (const name of fixture.forbiddenNames) assert.equal(await dialog.getByText(name, { exact: true }).count(), 0)
      await previous(owner).click()
      await selected.locator('option').filter({ hasText: 'Reply space 201' }).waitFor({ state: 'attached' })
      assert.equal(await selected.locator('option:enabled').count(), 0)
      await screenshotOverflow(page)
    },
    finalize: ({ result, fixture }) => {
      assert.ok(fixture.reads.every(read => read.limit === 25 && read.teamOwnedOnly === 'true'))
      result.assertions = { writableSpace237Reachable: true, readonlyOptionsDisabled: true,
        continuingReadonlyPage: true, emptyContinuingFirstPage: true, boundedSpaceRequests: fixture.reads.length }
    },
  },
  ...[false, true].map(details => ({
    id: `perf-09-channel-automations-${details ? 'details' : 'tab'}`, ticket: 'PERF-09', fixtureMode: 'mock-http',
    description: '137 channel automations and their names are reachable through the owning pager', samples: 1, warmups: 0,
    prepare: ({ context }) => installAutomations(context),
    run: async ({ page, baseURL, fixture, viewport }) => {
      await go(page, baseURL, `/channels/${channels[0].id}${details ? '/info?section=automations' : '?tab=automations'}`)
      const owner = page.getByTestId('channel-automations-panel')
      await owner.getByText('Automation 001', { exact: true }).waitFor()
      assert.equal(await owner.getByTestId('channel-automation-row').count(), 25)
      assert.equal(fixture.reads.filter(read => read.path === '/api/workflow-installations').length, 1)
      assert.equal(fixture.reads.filter(read => read.path === '/api/workflows').length, 0)
      assert.equal(fixture.reads.filter(read => read.path.endsWith('/runs')).length, 0)
      const reached = []
      for (let pageNumber = 0; pageNumber < 6; pageNumber++) {
        const first = pageNumber * 25 + 1
        await owner.getByText(`Automation ${String(first).padStart(3, '0')}`, { exact: true }).waitFor()
        reached.push(...await owner.getByTestId('channel-automation-row').locator('span.truncate').allTextContents())
        if (pageNumber < 5) await next(owner).click()
      }
      assert.equal(new Set(reached).size, 137)
      assert.equal(reached.at(-1), 'Automation 137')
      await previous(owner).click()
      await owner.getByText('Automation 101', { exact: true }).waitFor()
      const bounds = await next(owner).boundingBox()
      const height = viewport === 'phone' ? 844 : 800
      assert.ok(bounds && bounds.y >= 0 && bounds.y + bounds.height <= height, 'footer remains visible')
      const firstRow = owner.getByTestId('channel-automation-row').first()
      await firstRow.scrollIntoViewIfNeeded()
      const open = await firstRow.getByRole('button', { name: 'Open', exact: true }).boundingBox()
      const width = viewport === 'phone' ? 390 : 1280
      assert.ok(open && open.x >= 0 && open.x + open.width <= width, 'the row history doorway fits the viewport')
      await screenshotOverflow(page)
    },
    finalize: ({ result, fixture }) => {
      assert.equal(fixture.reads.filter(read => read.path.endsWith('/runs')).length, 0)
      result.assertions = { reachableAutomations: 137, firstPageRows: 25, templateCatalogueReads: 0, runHistoryReads: 0,
        installationRequests: fixture.reads.filter(read => read.path === '/api/workflow-installations').length }
    },
  })),
]
