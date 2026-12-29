import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

// Mail access for connected programs, headless, against the recorded fixture
// API: what each consent sends, what the owner and the organisation see, and
// where the Clients doorways lead. Evidence goes outside the worktree.
const directory = process.env.MAIL_PROGRAMS_EVIDENCE_DIR
if (!directory) throw new Error('Set MAIL_PROGRAMS_EVIDENCE_DIR outside the worktree.')
const outside = relative(REPO_ROOT, resolve(directory))
assert.ok(outside && (outside.startsWith('..') || isAbsolute(outside)), 'Evidence must stay outside the worktree')
await mkdir(directory, { recursive: true })

const server = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
const open = async (page, surface, extra = '') => {
  // A cold dev server compiles the fixture on first load.
  await page.goto(`${ADMIN_URL}/e2e/mail-programs/index.html?surface=${surface}${extra}`, { timeout: 300_000 })
}
const calls = (page, path) => page.evaluate((wanted) =>
  window.mailPrograms.calls.filter((call) => call.path === wanted), path)
const noOverflow = async (page) => assert.equal(
  await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'no horizontal scroll')
const capture = async (page, name, width) => {
  await page.evaluate(() => document.fonts.ready)
  await noOverflow(page)
  await page.screenshot({ path: resolve(directory, `${name}-${width}.png`), fullPage: true, animations: 'disabled' })
}

try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({
      viewport: { width, height: width === 390 ? 844 : 1000 }, hasTouch: width < 1000,
    })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
    await page.emulateMedia({ reducedMotion: 'reduce' })

    // All requested permissions include mail, but each mailbox still needs a choice.
    await open(page, 'device')
    const dialog = page.getByRole('dialog')
    const mail = dialog.getByRole('checkbox', { name: 'Read selected mailboxes', exact: true })
    const all = dialog.getByRole('checkbox', { name: 'All requested permissions' })
    assert.equal(await all.isChecked(), true)
    const work = dialog.getByRole('checkbox', { name: 'Work', exact: true })
    const support = dialog.getByRole('checkbox', { name: 'Support', exact: true })
    const allTeams = dialog.getByRole('switch', { name: 'All my teams' })
    await work.waitFor()
    assert.equal(await work.isChecked(), false)
    assert.equal(await support.isChecked(), false)
    await dialog.getByText('support@northwind.example · Shared with the team').waitFor()
    // Before any mailbox is ticked: reads run unprompted, and read mail stays with the app.
    const warning = dialog.getByTestId('mailbox-choices-warning')
    assert.match(await warning.textContent(), /without asking you each time/)
    assert.match(await warning.textContent(), /its own privacy and retention rules/)
    await work.check()
    await capture(page, 'device-consent', width)
    await dialog.getByRole('button', { name: 'Allow', exact: true }).click()
    await dialog.getByRole('button', { name: 'Done', exact: true }).waitFor()
    const [device] = await calls(page, '/api/v1/integrations/mcp/agent-access/decide')
    assert.deepEqual(device.body.mailboxSelections, ['token-sales-work'])
    assert.ok(device.body.scopes.includes('mail_read'))

    // Editing a character and putting it back starts a new review, even for the same code.
    await open(page, 'device')
    await all.uncheck()
    await mail.check()
    await work.check()
    await allTeams.click()
    const code = dialog.getByRole('textbox')
    await code.last().press('Backspace')
    await work.waitFor({ state: 'hidden' })
    await code.last().fill('5')
    await work.waitFor()
    assert.equal(await all.isChecked(), true)
    assert.equal(await work.isChecked(), false)
    assert.equal(await allTeams.getAttribute('aria-checked'), 'false')

    // Neither a cancelled approval nor the mailbox travels with a retyped code.
    await open(page, 'device', '&approvals=1')
    const approval = dialog.getByRole('checkbox', { name: 'Decide approvals for you', exact: true })
    await approval.check()
    await work.check()
    await dialog.getByRole('button', { name: 'Close', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    await page.getByRole('button', { name: 'Pair an agent', exact: true }).click()
    assert.equal(await code.first().inputValue(), '')
    await code.first().fill('MAIL2345')
    await work.waitFor()
    assert.equal(await work.isChecked(), false)
    assert.equal(await approval.isChecked(), false)
    assert.equal((await calls(page, '/api/v1/integrations/mcp/agent-access/decide')).length, 0)

    // A refusal in the same review preserves the choices. Pending decisions cannot be edited.
    for (const surface of ['device', 'oauth']) {
      await open(page, surface, '&refuseOnce=1')
      await all.uncheck()
      await mail.check()
      await work.check()
      const allow = dialog.getByRole('button', { name: 'Allow', exact: true })
      await allow.click()
      await dialog.getByRole('button', { name: /^(Pairing|Connecting)…$/ }).waitFor()
      for (const input of [all, mail, work, allTeams]) assert.equal(await input.isDisabled(), true)
      await page.evaluate(() => window.mailPrograms.releaseDecision())
      await dialog.getByText('That decision could not be recorded. Try again.').waitFor()
      assert.equal(await all.isChecked(), false)
      assert.equal(await work.isChecked(), true)
      await work.uncheck()
      await support.check()
      await allow.click()
      if (surface === 'device') {
        await dialog.getByRole('button', { name: 'Done', exact: true }).waitFor()
        const attempts = await calls(page, '/api/v1/integrations/mcp/agent-access/decide')
        assert.deepEqual(attempts.map(call => call.body.mailboxSelections), [['token-sales-work'], ['token-sales-support']])
      } else {
        await page.getByText('Returned to the program').waitFor()
        const retried = await page.evaluate(() => JSON.parse(sessionStorage.getItem('mailProgramsDecision')))
        assert.deepEqual(retried.mailboxSelections, ['token-sales-support'])
      }
    }

    // Unticking mail after choosing a mailbox sends no mailbox at all.
    await open(page, 'device')
    await all.uncheck()
    assert.equal(await mail.isChecked(), false)
    await dialog.getByRole('button', { name: /^(Tick|Check) all$/ }).click()
    await work.check()
    await mail.uncheck()
    assert.equal(await dialog.getByTestId('mailbox-choices').count(), 0)
    await dialog.getByRole('button', { name: 'Allow', exact: true }).click()
    await dialog.getByRole('button', { name: 'Done', exact: true }).waitFor()
    const [withoutMail] = await calls(page, '/api/v1/integrations/mcp/agent-access/decide')
    assert.deepEqual(withoutMail.body.mailboxSelections, [])
    assert.equal(withoutMail.body.scopes.includes('mail_read'), false)

    // OAuth consent: the same panel, and the choice travels with Allow.
    await open(page, 'oauth')
    assert.equal(await all.isChecked(), true)
    await support.check()
    await dialog.getByText('claude.ai', { exact: false }).first().waitFor()
    assert.equal(await allTeams.getAttribute('aria-checked'), 'false')
    await dialog.getByText('Your other team isn’t included unless you turn on All my teams.').waitFor()
    await allTeams.click()
    await dialog.getByText(/including teams you join later/).waitFor()
    assert.equal(await dialog.getByText('Your other team isn’t included unless you turn on All my teams.').count(), 0)
    await capture(page, 'oauth-consent', width)
    await dialog.getByRole('button', { name: 'Allow', exact: true }).click()
    await page.getByText('Returned to the program').waitFor()
    const decision = await page.evaluate(() => JSON.parse(sessionStorage.getItem('mailProgramsDecision')))
    assert.equal(decision.allTeams, true)
    assert.deepEqual(decision.additionalTeams ?? [], [], 'account-wide consent never queues team switches')
    assert.deepEqual(decision.mailboxSelections, ['token-sales-support'])

    // A desktop opener failure retries the recorded callback, never the decision.
    await open(page, 'oauth')
    await all.waitFor()
    await page.evaluate(() => {
      window.openedProgramUrls = []
      window.__TAURI_INTERNALS__ = { invoke: async (command, args) => {
        if (command !== 'plugin:opener|open_url') throw new Error('Unexpected native command')
        window.openedProgramUrls.push(args.url)
        if (window.openedProgramUrls.length === 1) throw new Error('Browser unavailable')
      } }
    })
    const consentUrl = page.url()
    await dialog.getByRole('button', { name: 'Allow', exact: true }).click()
    await dialog.getByText(/saved your decision, but could not open/).waitFor()
    await dialog.getByRole('button', { name: /^Open / }).click()
    await dialog.getByText(/Return to the program to finish/).waitFor()
    assert.equal(page.url(), consentUrl)
    const opened = await page.evaluate(() => window.openedProgramUrls)
    assert.equal(opened.length, 2)
    assert.equal(opened[0], opened[1])
    assert.equal((await calls(page, '/api/v1/integrations/mcp/agent-access/authorization/decide')).length, 1)
    await dialog.getByRole('button', { name: 'Done' }).click()
    await dialog.waitFor({ state: 'hidden' })

    // Avatar approval belongs to the displayed team and stays off by default.
    await open(page, 'oauth', '&avatar=1')
    const avatar = dialog.getByRole('checkbox', { name: 'Replace the team avatar' })
    await avatar.waitFor()
    assert.equal(await avatar.isChecked(), false)
    await dialog.getByText('Allow Claude to replace the avatar for Sales in Northwind while this connection is active.').waitFor()
    await avatar.check()
    await allTeams.click()
    await avatar.waitFor({ state: 'hidden' })
    await allTeams.click()
    assert.equal(await avatar.isChecked(), false)
    await avatar.check()
    await dialog.getByRole('button', { name: 'Allow', exact: true }).click()
    await page.getByText('Returned to the program').waitFor()
    assert.equal(await page.evaluate(() => JSON.parse(sessionStorage.getItem('mailProgramsDecision')).teamAvatarConsent), 'a'.repeat(64))

    await open(page, 'device', '&avatar=1')
    await avatar.waitFor()
    assert.equal(await avatar.isChecked(), false)
    await dialog.getByRole('button', { name: 'Allow', exact: true }).click()
    await dialog.getByRole('button', { name: 'Done', exact: true }).waitFor()
    const [withoutAvatar] = await calls(page, '/api/v1/integrations/mcp/agent-access/decide')
    assert.equal(withoutAvatar.body.teamAvatarConsent, undefined)

    await open(page, 'oauth', '&avatar=stale')
    await all.waitFor()
    assert.equal(await avatar.count(), 0, 'the displayed UOA team must match the offer')

    // The linked request expires while the server's earlier resume lookup still lists it.
    // Dismissal stays final even if that lookup settles after the dialog closes.
    for (const button of ['Done', 'Close']) {
      await open(page, 'oauth-expired')
      await dialog.getByText(/This connection request has expired or was already answered/).waitFor()
      assert.equal(await page.getByTestId('location').textContent(), '/settings/security?tab=programs')
      await dialog.getByRole('button', { name: button, exact: true }).click()
      await dialog.waitFor({ state: 'hidden' })
      await page.evaluate(() => window.mailPrograms.releaseResume())
      assert.equal((await calls(page, '/api/v1/integrations/mcp/agent-access/authorization/in-progress')).length, 0,
        'an explicit approval link takes precedence over automatic resume')
      if (button === 'Done') await capture(page, 'expired-request-dismissed', width)
      await page.getByRole('button', { name: 'Pair an agent', exact: true }).click()
      await page.getByRole('dialog', { name: 'Pair an agent' }).waitFor()
    }

    // A team switch resumes from the server without the original link.
    await open(page, 'oauth-team')
    const desk = page.getByRole('checkbox', { name: 'Support desk', exact: true })
    await desk.waitFor()
    assert.equal(await desk.isChecked(), false)
    assert.equal(await page.getByRole('checkbox', { name: 'Work', exact: true }).count(), 0, 'no other team’s mailboxes')
    await page.getByRole('button', { name: 'Add team without mail', exact: true }).waitFor()
    await desk.check()
    await capture(page, 'further-team-mail', width)
    await page.getByRole('button', { name: 'Add team with these mailboxes', exact: true }).click()
    await page.getByText('Returned to the program').waitFor()

    // A failed cancellation must never resume adding a team, even after a mailbox was selected.
    const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true })
    const retryCancel = dialog.getByRole('button', { name: 'Retry cancellation', exact: true })
    const cancellation = '/api/v1/integrations/mcp/agent-access/authorization/cancel'
    const writes = () => page.evaluate(() => window.mailPrograms.calls.filter(call => call.method === 'POST'))
    for (const extra of ['', '&blockedTeam=1']) {
      await open(page, 'oauth-team', '&cancel=refuseOnce&holdCancel=1' + extra)
      if (!extra) await desk.check()
      await cancel.click()
      await page.waitForFunction(() => window.mailPrograms.calls.some(call => call.path.endsWith('/cancel')))
      assert.ok(await dialog.getByRole('button', { name: /^Cancell?ing…$/u }).isDisabled())
      await page.keyboard.press('Escape')
      assert.ok(await dialog.isVisible())
      await page.evaluate(() => window.mailPrograms.releaseDecision())
      await retryCancel.waitFor()
      await dialog.getByRole('alert').filter({ hasText: 'Nessie couldn’t confirm' }).waitFor()
      assert.equal(await desk.count(), 0)
      assert.equal(await dialog.getByRole('button', { name: /Add team|Continue without|Skip|Done/ }).count(), 0)
      const [attempt] = await writes()
      assert.equal(attempt.path, cancellation)
      assert.deepEqual(Object.keys(attempt.body), ['requestId'])
      const reviewed = await page.evaluate(() => window.mailPrograms.calls.find(call => call.path.includes('/authorization?request=')))
      assert.equal(attempt.body.requestId, new URL(reviewed.path, page.url()).searchParams.get('request'))
      assert.deepEqual(await writes(), [attempt])
      if (!extra) await capture(page, 'retry-cancellation', width)
      await retryCancel.click()
      await page.getByText('Returned to the program').waitFor()
      const recorded = await page.evaluate(() => JSON.parse(sessionStorage.getItem('mailProgramsCancellation')))
      assert.deepEqual(recorded, [attempt, attempt])
    }
    await open(page, 'oauth-team', '&cancel=ended')
    await cancel.click()
    await dialog.getByText(/This connection request has expired or was already answered/).waitFor()
    assert.equal(await retryCancel.count(), 0)
    assert.equal(await desk.count(), 0)
    await dialog.getByRole('button', { name: 'Done', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    assert.deepEqual((await writes()).map(call => call.path), [cancellation])

    // A refused mailbox choice refreshes in place in both ways of adding a team.
    for (const surface of ['oauth-team', 'credential']) {
      const resume = surface === 'oauth-team'
      await open(page, surface, '&changedMailbox=1' + (resume ? '' : '&addTeam=1'))
      await desk.check()
      const add = page.getByRole('button', { name: resume ? /Add team with these mailboxes/ : /Add Support desk/ })
      await add.click()
      await page.getByText('The mailbox selection is no longer valid. Choose the mailboxes again.').waitFor()
      const updated = page.getByRole('checkbox', { name: 'Help desk', exact: true })
      await updated.waitFor()
      assert.equal(await updated.isChecked(), false)
      assert.equal(await desk.count(), 0)
      const teamWrites = () => page.evaluate(() => window.mailPrograms.calls.filter(call => call.path.endsWith('/teams')))
      assert.equal((await teamWrites()).length, 1, 'no automatic retry')
      await updated.check()
      await add.click()
      if (resume) await page.getByText('Returned to the program').waitFor()
      else {
        await page.getByText('Sales, Support desk', { exact: true }).first().waitFor()
        assert.deepEqual((await teamWrites()).map(call => call.body.mailboxSelections),
          [['token-support-desk'], ['token-help-desk']])
      }
    }

    // The owner sees the credential's mailboxes; the organisation never asks.
    await open(page, 'credential')
    await page.getByText('Mailboxes it can read in Sales').first().waitFor()
    await page.getByText('dana@northwind.example · Yours').waitFor()
    await page.getByText(/revoke this connection below and connect the app again/).waitFor()
    const revoke = page.getByRole('button', { name: 'Revoke', exact: true })
    await revoke.waitFor()
    await capture(page, 'credential-mailboxes', width)
    for (const ended of ['revoked', 'expired']) {
      await open(page, 'credential', `&${ended}=1`)
      await page.getByText('This connection has ended, so it can’t read any mailbox.', { exact: true }).waitFor()
      await page.getByText(/Mail it has already read stays with that app/).waitFor()
      assert.equal(await page.getByText(/revoke this connection below/).count(), 0)
      assert.equal(await revoke.count(), 0)
      assert.equal(await page.getByText(/@northwind\.example/).count(), 0)
      assert.equal(await page.evaluate(() => window.mailPrograms.calls.some(call => call.path.endsWith('/mailboxes'))),
        false, `${ended} connection requested mailbox addresses`)
      await capture(page, `credential-${ended}`, width)
    }
    await open(page, 'credential', '&addTeam=1')
    await page.getByText('To allow all teams, switch to Sales and open this program there. You can also add Support desk below.').waitFor()
    await page.getByRole('checkbox', { name: 'Support desk', exact: true }).check()
    await page.getByRole('button', { name: /Add Support desk/ }).click()
    const expanded = await page.evaluate(() => window.mailPrograms.calls.find(call => call.path.endsWith('/teams')))
    assert.deepEqual(expanded.body.mailboxSelections, ['token-support-desk'])
    await page.getByText('help@northwind.example · Shared with the team').waitFor()
    assert.equal(await page.getByText('dana@northwind.example · Yours').count(), 0)
    await page.getByText('Sales, Support desk', { exact: true }).first().waitFor()
    assert.equal(await page.getByRole('button', { name: /Add Support desk/ }).count(), 0)
    await open(page, 'credential')
    await page.getByRole('switch', { name: 'All my teams' }).click()
    await page.getByRole('button', { name: 'Allow all teams' }).click()
    await page.getByText(/including teams you join later/).waitFor()
    await page.getByText('All my teams', { exact: true }).first().waitFor()
    await open(page, 'org-list', '&incomplete=1&allTeams=1')
    await page.getByText('Some programs could not be checked. Refresh to try again.').waitFor()
    await page.getByText(/All my teams/).first().waitFor()
    await page.getByText('Claude', { exact: true }).first().click()
    await page.getByText('Read selected mailboxes', { exact: true }).first().waitFor()
    await open(page, 'org-credential')
    await page.getByText('Read selected mailboxes', { exact: true }).first().waitFor()
    assert.equal(await page.getByText('Mailboxes it can read in Sales').count(), 0)
    assert.equal((await page.evaluate(() => window.mailPrograms.calls
      .filter((call) => call.path.endsWith('/mailboxes')))).length, 0, 'organisation view reads no addresses')

    // Clients › Mailboxes leads to Programs; adding a mailbox grants nothing.
    await open(page, 'mail')
    const connect = page.getByRole('button', { name: 'Set up in Your settings › Security › Nessie MCP' })
    await connect.waitFor()
    assert.equal(await page.getByRole('link', { name: 'Read the full guide' }).first().getAttribute('href'),
      'https://nessie.works/docs/connect')
    await capture(page, 'mailboxes-doorway', width)
    await connect.click()
    await page.waitForFunction(() =>
      document.querySelector('[data-testid="location"]')?.textContent === '/settings/security?tab=programs')

    await open(page, 'channel')
    await page.getByText(/with the Read Clients permission/).waitFor()
    await capture(page, 'channel-doorway', width)

    assert.deepEqual(errors, [])
    await context.close()
  }
  console.log(`Mail access for programs verified at 1280 and 390 px; evidence in ${directory}`)
} finally {
  await browser.close()
  await stopProcess(server)
}
