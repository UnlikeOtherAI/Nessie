import assert from 'node:assert/strict'
import { KnowledgeDirectorySpaceSchema, KnowledgeSpaceResponseSchema, ProjectRecordSchema } from '@nessie/schemas'
import { installDocumentFixtures, projectId, spaceId } from '../document-reader/fixtures.mjs'

/** The first project is the session project. Only the one explicitly chosen
 * should receive a new space with Project visibility. */
export async function checkSpaceProject(browser, origin) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  try {
    const { documentFixture } = await installDocumentFixtures(context)
    const seed = documentFixture.otherSpace
    const selected = '48000000-0000-4000-8000-000000000001'
    const archived = '48000000-0000-4000-8000-000000000002'
    const created = '48000000-0000-4000-8000-000000000003'
    const project = (id, name) => ProjectRecordSchema.parse({
      id, name, organizationId: seed.organizationId, teamId: seed.teamId, visibility: 'public',
      avatarAttachmentId: null, avatarEmoji: null, createdAt: seed.createdAt, memberCount: 2,
      archivedAt: id === archived ? seed.updatedAt : null,
    })
    const data = [project(projectId, 'Hotel operations'), project(selected, 'Conferences'), project(archived, 'Past events')]
    await context.route('**/api/v1/tasks/projects', route => route.fulfill({ json: { data } }))
    const writes = []
    await context.route('**/api/v1/knowledge/spaces', async route => {
      if (route.request().method() !== 'POST') return route.fallback()
      const body = route.request().postDataJSON()
      writes.push(body)
      documentFixture.extraSpace = { ...seed, ...body, id: created, spaceId: created, projectName: 'Conferences' }
      await route.fulfill({ status: 201, json: { data: KnowledgeSpaceResponseSchema.parse(documentFixture.extraSpace) } })
    })
    await context.route(`**/api/v1/knowledge/spaces/${created}`, route =>
      route.fulfill({ json: { data: KnowledgeSpaceResponseSchema.parse(documentFixture.extraSpace) } }))
    await context.route(`**/api/v1/knowledge/spaces/${created}/page-summaries*`, route =>
      route.fulfill({ json: { data: [] } }))
    await context.route(`**/api/v1/knowledge/directory/spaces/${created}`, route => route.fulfill({ json: {
      data: KnowledgeDirectorySpaceSchema.parse({
        space: documentFixture.extraSpace, root: documentFixture.extraSpace, rootKind: 'shared',
      }),
    } }))
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    await page.goto(`${origin}/knowledge-base/spaces/${spaceId}?view=tree`)
    const tree = page.locator('[data-sidebar-menu="documents"]')
    const open = tree.getByRole('button', { name: 'New space…', exact: true })
    await open.waitFor({ timeout: 90_000 })
    await open.click()
    const dialog = page.getByRole('dialog', { name: 'Create a space', exact: true })
    const name = dialog.getByRole('textbox', { name: /^Name\s*\*$/ })
    const privateSpace = dialog.getByRole('radio', { name: 'Private Only you and people or agents you add', exact: true })
    const projectSpace = dialog.getByRole('radio', { name: 'Project Everyone on the project', exact: true })
    const picker = dialog.getByRole('combobox', { name: /^Project\s*\*$/ })
    const create = dialog.getByRole('button', { name: 'Create space', exact: true })
    await name.fill('Conference notes')
    assert.equal(await privateSpace.isChecked(), true)
    assert.equal(await picker.count(), 0)
    await projectSpace.check()
    assert.equal(await picker.inputValue(), '')
    assert.equal(await create.isDisabled(), true)
    await name.press('Enter')
    assert.deepEqual(writes, [])
    assert.deepEqual(await picker.getByRole('option').allTextContents(), ['Choose a project', 'Hotel operations', 'Conferences'])
    await picker.selectOption(projectId)
    await privateSpace.check()
    assert.equal(await picker.count(), 0)
    await projectSpace.check()
    assert.equal(await picker.inputValue(), '')
    await picker.selectOption(selected)
    assert.equal(await create.isEnabled(), true)
    await create.click()
    await dialog.waitFor({ state: 'hidden' })
    await tree.locator(`[data-finder-row="${created}"]`).getByText('Conference notes', { exact: true }).waitFor()
    assert.deepEqual(writes, [{ name: 'Conference notes', memberAgentIds: [], visibility: 'project', projectId: selected }])
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
}
