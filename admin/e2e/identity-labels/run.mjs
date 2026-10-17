import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { createCommsFixtures } from '../comms/fixtures.mjs'
import { createCommsPage } from '../comms/page.mjs'
import { adminUrl, startAdmin } from '../connected-mail/servers.mjs'
import { runFinderMenuProofs } from './finder-menus-run.mjs'
import { runHubSpotLabelProofs } from './hubspot-labels-run.mjs'
import { runDeepCrmLabelProofs } from './deepcrm-labels-run.mjs'

const shots = process.env.IDENTITY_LABELS_ARTIFACTS_DIR
  ?? join(homedir(), '.codex/artifacts/nessie-api-architecture-20261017/identity-labels')
const projectId = '10000000-0000-4000-8000-000000000002'
const absentId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
const presentId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const now = '2026-10-17T00:00:00.000Z'
const reply = (route, data) => route.fulfill({
  body: JSON.stringify({ data }), contentType: 'application/json', status: 200,
})

const fixture = () => {
  const base = createCommsFixtures()
  return {
    ...base,
    async respond(route, request) {
      const path = new URL(request.url()).pathname
      if (path === '/api/projects') return reply(route, [{
        id: projectId, name: 'Launch', organizationId: '77777777-7777-4777-8777-777777777777',
        avatarEmoji: null, avatarAttachmentId: null, memberCount: 2, createdAt: now,
      }])
      if (path === `/api/projects/${projectId}/members`) return reply(route, [
        { userId: absentId, displayName: null, email: null, role: 'member' },
        { userId: presentId, displayName: 'Current teammate', email: 'current@example.test', role: 'member' },
      ])
      if (path === `/api/comms/contacts/${base.ids.contact}`) return reply(route, {
        status: 'ready', contact: {
          id: base.ids.contact, teamId: base.ids.team, label: 'Casey Morgan', seed: base.ids.contact,
          pictureUrl: null, providers: ['email'], channels: [], identityCount: 1, recordLink: null,
          lifecycle: null, email: null, phone: null, openConversations: 1, hasOpenSuggestion: false,
          lastSeenAt: now, revision: 1, canAct: true, identities: [], suggestions: [],
          merges: [{ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', survivorId: base.ids.contact,
            mergedId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', mergedLabel: 'Earlier contact',
            actor: { userId: absentId, label: null }, mergedAt: now, unmergedAt: null,
            crm: { state: 'not_requested', error: null, conflicts: null } }],
        },
      })
      if (path === '/api/comms/overview/queue') return base.respond({
        fulfill: (response) => {
          const body = JSON.parse(response.body)
          body.data.rows[0].assignee = { userId: absentId, label: null }
          return route.fulfill({ ...response, body: JSON.stringify(body) })
        },
      }, request)
      return base.respond(route, request)
    },
  }
}

const server = await startAdmin()
const browser = await launchBrowser()
try {
  await mkdir(shots, { recursive: true })
  for (const width of [1280, 390]) {
    const { context, page } = await createCommsPage(browser, fixture(), width, 1100)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(`${adminUrl}/e2e/identity-labels/index.html`)
    const people = page.getByTestId('people')
    await people.getByText('Unnamed member', { exact: true }).waitFor()
    await people.getByText('Current teammate', { exact: true }).waitFor()
    assert.equal(await people.getByRole('button', { name: 'Remove from project', exact: true }).count(), 2,
      'a missing current profile does not remove the product membership or its control')
    const history = page.getByTestId('contact-history')
    await history.getByText(/Earlier contact was merged into this contact by dddddddd/).waitFor()
    await history.getByText('dddddddd', { exact: true }).waitFor()
    await history.getByRole('button', { name: 'Unmerge', exact: true }).waitFor()
    const inbox = page.getByRole('region', { name: 'Inbox', exact: true })
    await inbox.getByText('dddddddd', { exact: true }).waitFor({ state: 'attached' })
    assert.equal(await inbox.getByText('Unassigned', { exact: true }).count(), 0,
      'the stable assigned person remains assigned without a current label')
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    assert.deepEqual(errors, [])
    await page.screenshot({ path: join(shots, `identity-labels-${width}.png`), fullPage: true })
    await page.getByRole('button', { name: 'Who can see this', exact: true }).click()
    const readout = page.getByRole('dialog', { name: 'Who can see this', exact: true })
    await readout.getByText('Unnamed member', { exact: true }).waitFor()
    await readout.getByText('Current teammate', { exact: true }).waitFor()
    assert.equal(await readout.getByRole('listitem').count(), 2,
      'the Knowledge readout keeps both product grants when a current profile is absent')
    assert.equal(await readout.evaluate((node) => node.scrollWidth > node.clientWidth), false)
    await page.screenshot({ path: join(shots, `identity-access-readout-${width}.png`) })
    await readout.getByRole('button', { name: 'Done', exact: true }).click()
    await readout.waitFor({ state: 'hidden' })
    assert.deepEqual(errors, [])
    await context.close()
  }
  await runFinderMenuProofs({ browser, adminUrl, shots })
  await runHubSpotLabelProofs({ browser, adminUrl, shots })
  await runDeepCrmLabelProofs({ browser, shots })
  console.log(`Identity label consumers passed: desktop + 390px; ${shots}`)
} finally {
  await browser.close()
  await server.stop()
}
