import assert from 'node:assert/strict'
import { join } from 'node:path'

const HEADING = 'Quarterly report'

/**
 * Asks the designer for one visible change from the chat beside the file and
 * waits for the version it saves. It needs a model that really answers, so it
 * runs only when `NESSIE_MODEL_BASE_URL` names an OpenAI-compatible endpoint
 * (and `NESSIE_MODEL_NAME` its model). A local model can take minutes.
 */
export const verifyAgentEdit = async ({ call, download, html, page, shots }) => {
  const before = await call(`/api/knowledge-base/pages/${html.id}`)
  const original = await download(before.latestVersion.id)
  await page.getByRole('button', { name: 'Edit with agent' }).click()
  const chat = page.getByTestId('design-conversation')
  await chat.getByText(/Your chat is private/).waitFor({ timeout: 120_000 })
  const composer = chat.getByRole('textbox').last()
  await composer.fill(`Change the page's main heading to "${HEADING}". Change nothing else.`)
  await composer.press('Enter')

  let latest = before
  const deadline = Date.now() + Number(process.env.KNOWLEDGE_HTML_AGENT_TIMEOUT_MS ?? 600_000)
  while (latest.latestVersion.id === before.latestVersion.id) {
    assert.ok(Date.now() < deadline, 'the designer saved no version in time')
    await new Promise((done) => setTimeout(done, 2_000))
    latest = await call(`/api/knowledge-base/pages/${html.id}`)
  }
  const bytes = await download(latest.latestVersion.id)
  assert.equal(latest.latestVersion.authorType, 'agent', 'the version is the designer’s')
  assert.match(bytes, new RegExp(`<h1>${HEADING}</h1>`), 'the heading is what was asked for')
  // Everything the request did not name is byte for byte what it was.
  const kept = (text) => text.replace(/<h1>[^<]*<\/h1>/, '<h1></h1>')
  assert.equal(kept(bytes), kept(original), 'nothing else in the file changed')

  // The open file follows the saved version without a reload, and the chat says what happened.
  const detail = page.frameLocator('[data-testid="html-file-detail"]')
  await detail.getByRole('heading', { name: HEADING }).waitFor({ timeout: 60_000 })
  await page.getByText(`Version ${latest.latestVersion.versionNumber}`, { exact: true }).waitFor()
  await page.screenshot({ path: join(shots, 'pane-agent-edit.png') })
  console.log(`knowledge-html e2e: the designer saved version ${latest.latestVersion.versionNumber}`)
}
