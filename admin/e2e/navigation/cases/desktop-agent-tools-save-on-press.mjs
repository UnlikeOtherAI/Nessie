// An agent's Tools and apps has no Save: each switch saves as it is pressed,
// a section's own switch moves every row in it in one save, and the narrow
// Create projects grant sits under Projects for an owner to switch on. The
// to-dos switch on the agent's Settings saves the same way. Every claim is
// read back from the server, never from the page that made it.
import { createChecks } from '../lib/expect.mjs'
import { gotoPath, shot } from '../lib/page.mjs'
import { call } from '../lib/seed.mjs'

const CASE = 'desktop-agent-tools-save-on-press'

/** The save a press sends: a protected grant's registry write, or the agent's own PUT. */
const nextWrite = (page, agentId) => page.waitForResponse((response) =>
  ['PATCH', 'PUT'].includes(response.request().method())
  && (response.url().includes('/policy-targets/') || response.url().endsWith(`/api/v1/agents/${agentId}`)))

const storedAgent = async (seed, agentId) =>
  (await call('/api/v1/agents', { token: seed.token })).find((agent) => agent.id === agentId)

export const desktopAgentToolsSaveOnPress = {
  name: CASE,
  run: async ({ page, seed }) => {
    const checks = createChecks(CASE)
    const frames = []
    const agent = await call('/api/v1/agents', {
      body: {
        name: `Tool switches ${Date.now().toString(36)}`,
        systemPrompt: 'Start new projects for the person asking, by the name they give.',
      },
      method: 'POST',
      token: seed.token,
    })
    const toolsUrl = `/admin/agents/${agent.id}?tab=access`
    const search = page.getByPlaceholder('Search tools…')
    const section = (name) => page.locator('.tool-picker-group').filter({
      has: page.getByRole('button', { name: new RegExp(`^${name}`) }),
    })

    await gotoPath(page, toolsUrl)
    await search.waitFor()
    checks.equal('the Tools page has no Save', await page.getByRole('button', { name: 'Save changes' }).count(), 0)
    const projectsSwitch = section('Projects').getByRole('switch').first()
    await projectsSwitch.waitFor()
    checks.ok('the closed Projects section carries its own switch',
      ['true', 'false', 'mixed'].includes(await projectsSwitch.getAttribute('aria-checked') ?? ''))
    frames.push(await shot(page, CASE, '00-sections-closed'))

    // Create projects: an owner's grant, off until switched on, saved as pressed.
    await search.fill('project_creator')
    const enableCreator = page.getByRole('switch', { name: 'Enable Create projects' })
    await enableCreator.waitFor()
    checks.equal('Create projects starts off', await enableCreator.getAttribute('aria-checked'), 'false')
    await page.getByText('Creates a brand-new project with the name', { exact: false }).first().waitFor()
    let saved = nextWrite(page, agent.id)
    await enableCreator.click()
    checks.equal('pressing Create projects saves it at once', (await saved).ok(), true)
    frames.push(await shot(page, CASE, '01-create-projects-on'))
    checks.equal('the server holds the grant', (await storedAgent(seed, agent.id))?.toolPolicy?.project_creator, true)

    await page.reload({ waitUntil: 'domcontentloaded' })
    await search.waitFor()
    await search.fill('project_creator')
    const disableCreator = page.getByRole('switch', { name: 'Disable Create projects' })
    await disableCreator.waitFor()
    checks.equal('Create projects is still on after a reload',
      await disableCreator.getAttribute('aria-checked'), 'true')

    // A section's switch moves every row in it, in one save.
    await search.fill('')
    const web = section('Web & research')
    const webSwitch = web.getByRole('switch').first()
    await webSwitch.waitFor()
    const before = await webSwitch.getAttribute('aria-checked')
    saved = nextWrite(page, agent.id)
    await webSwitch.click()
    checks.equal('the section switch saves at once', (await saved).ok(), true)
    const expected = before === 'true' ? 'false' : 'true'
    checks.equal('the section switch moved the whole section', await webSwitch.getAttribute('aria-checked'), expected)
    frames.push(await shot(page, CASE, '02-section-switched'))
    await page.reload({ waitUntil: 'domcontentloaded' })
    await search.waitFor()
    checks.equal('the section stays as switched after a reload',
      await section('Web & research').getByRole('switch').first().getAttribute('aria-checked'), expected)

    // The to-dos switch on Settings saves as pressed, beside a form that keeps its Save.
    await gotoPath(page, `/admin/agents/${agent.id}?tab=settings`)
    const todos = page.getByRole('switch', { name: 'Enable to-dos for this agent' })
    await todos.waitFor()
    const todosBefore = await todos.getAttribute('aria-checked')
    saved = page.waitForResponse((response) => response.request().method() === 'PUT'
      && response.url().endsWith(`/api/v1/agents/${agent.id}`))
    await todos.click()
    const todosResponse = await saved
    checks.equal('pressing to-dos saves it at once', todosResponse.ok(), true)
    checks.equal('the to-dos save carries nothing else',
      JSON.stringify(Object.keys(JSON.parse(todosResponse.request().postData() ?? '{}'))), '["todosEnabled"]')
    checks.equal('the server holds the to-dos switch',
      (await storedAgent(seed, agent.id))?.todosEnabled, todosBefore !== 'true')
    checks.equal('no unsaved-changes bar follows a switch', await page.getByTestId('agent-save-bar').count(), 0)
    frames.push(await shot(page, CASE, '03-todos-saved'))

    checks.close()
    return { checks: checks.checks, frames }
  },
  viewport: 'desktop',
}
