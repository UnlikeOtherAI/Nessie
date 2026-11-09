// Desktop Docs: opening an agent's documents from the Tree view, or from the
// Agents column in Columns, selects it in place. On a phone an agent home is pushed over the Agents
// directory; on a split layout the Finder composes the agent beside the tree,
// so a push slid a second Finder — tree included — over the first one, and the
// person landed on what looked like the same screen. This case starts from a
// fresh page, the way a new app or browser lands on Docs, and records every
// animation frame of each hop: one layer, never displaced, never animated.
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { SCREENSHOT_ROOT } from '../lib/config.mjs'
import { createChecks } from '../lib/expect.mjs'
import { startLayerFrames, stopLayerFrames, waitForStackSettled } from '../lib/freeze.mjs'
import { gotoPath, shot } from '../lib/page.mjs'
import { seedKnowledgeAgent } from '../lib/agent-seed.mjs'
import { call } from '../lib/seed.mjs'

const CASE = 'desktop-knowledge-agent-tree'
const SETTLE_MS = 450

// Scoped to the resting layer: a pushed Finder leaves its predecessor mounted
// underneath, and a match there is off-screen and proves nothing.
const CURRENT = '[data-phone-navigation-layer="current"]'
const treeRow = (page, id) => page
  .locator(`${CURRENT} [data-knowledge-tree-pane] [data-finder-tree-row="true"][data-finder-row="${id}"]`)
  .first()

const describe = (frame) => `${frame.at}ms ${frame.layers
  .map((layer) => `${layer.name}@${layer.offset}${layer.animated ? '*' : ''}:${layer.pathname}`)
  .join(' + ')}`

const hop = async ({ checks, label, page, row, url, visible }) => {
  await startLayerFrames(page)
  await row.click()
  await page.waitForURL(url)
  for (const target of visible) await target.waitFor({ timeout: 30_000 })
  await page.waitForTimeout(SETTLE_MS)
  const frames = await stopLayerFrames(page)

  const directory = join(SCREENSHOT_ROOT, CASE)
  await mkdir(directory, { recursive: true })
  await writeFile(join(directory, `frames-${label.replaceAll(/\W+/gu, '-')}.json`),
    `${JSON.stringify(frames, null, 2)}\n`)

  const stacked = frames.filter((frame) => frame.layers.length !== 1)
  const moved = frames.filter((frame) => frame.layers.some((layer) => layer.offset !== 0 || layer.animated))
  checks.ok(`${label}: frames were recorded`, frames.length > 5, String(frames.length))
  checks.ok(`${label}: one Docs layer in every frame`, stacked.length === 0,
    stacked.slice(0, 4).map(describe).join(' | '))
  checks.ok(`${label}: no frame slides or animates a layer`, moved.length === 0,
    moved.slice(0, 4).map(describe).join(' | '))
  for (const target of visible) {
    checks.ok(`${label}: the opened home's files are on screen`, await target.isVisible())
  }
}

export const desktopKnowledgeAgentTree = {
  name: CASE,
  run: async ({ page, seed }) => {
    const checks = createChecks(CASE)
    const { agent, documents } = await seedKnowledgeAgent(seed)
    const root = await call('/api/knowledge-base/root', { token: seed.token })
    const agentSpaceId = documents.space?.canRead ? documents.space.id : null
    if (!agentSpaceId) throw new Error('the seeded agent home is not readable')
    const fileRows = documents.coreDocuments.map((document) => treeRow(page, document.pageId))
    const agentRow = treeRow(page, agentSpaceId)
    const myDocumentsRow = treeRow(page, root.myDocuments.spaceId)
    const agentUrl = new RegExp(`/knowledge-base/agents/${agent.id}(?:\\?|$)`, 'u')

    page.setDefaultNavigationTimeout(120_000)
    await gotoPath(page, '/knowledge-base?view=tree')
    await agentRow.waitFor({ timeout: 60_000 })
    await waitForStackSettled(page)
    checks.equal(`${CASE}: the shell declares the split layout`,
      await page.evaluate(() => document.querySelector('[data-navigation]')?.getAttribute('data-navigation')),
      'split')
    const frames = [await shot(page, CASE, '00-docs-home')]

    await hop({ checks, label: 'Docs home → agent', page, row: agentRow, url: agentUrl, visible: fileRows })
    checks.equal(`${CASE}: one press selects the agent`,
      await agentRow.getAttribute('aria-current'), 'page')
    checks.ok(`${CASE}: the reading pane names the agent`,
      (await page.locator(`${CURRENT} [data-knowledge-tree-pane] header`).first().innerText()).includes(agent.name))
    frames.push(await shot(page, CASE, '01-agent-open'))

    await hop({
      checks,
      label: 'agent → My Documents',
      page,
      row: myDocumentsRow,
      url: new RegExp(`/knowledge-base/spaces/${root.myDocuments.spaceId}`, 'u'),
      visible: [],
    })
    frames.push(await shot(page, CASE, '02-my-documents'))

    await hop({ checks, label: 'My Documents → agent', page, row: agentRow, url: agentUrl, visible: fileRows })
    frames.push(await shot(page, CASE, '03-agent-again'))

    // Columns composes the same ancestry side by side: Agents → agent opens
    // the agent's column beside the directory, never a second browser.
    await gotoPath(page, '/knowledge-base/agents?view=columns')
    const agentColumnRow = page.locator(`${CURRENT} [data-column-browser-track] [data-finder-row="${agent.id}"]`).first()
    await agentColumnRow.waitFor({ timeout: 60_000 })
    await waitForStackSettled(page)
    frames.push(await shot(page, CASE, '04-columns-agents'))
    await hop({
      checks,
      label: 'Columns Agents → agent',
      page,
      row: agentColumnRow,
      url: agentUrl,
      visible: documents.coreDocuments.map((document) => page
        .locator(`${CURRENT} [data-column-browser-track] [data-finder-row="${document.pageId}"]`).first()),
    })
    frames.push(await shot(page, CASE, '05-columns-agent-open'))

    checks.close()
    return { checks: checks.checks, frames }
  },
  viewport: 'desktop',
}
