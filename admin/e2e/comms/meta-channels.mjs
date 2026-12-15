// Clients › Channels for Facebook and Instagram: the list, the Add channel
// dialog, the connect screen in every state, a Facebook channel's page in
// every state, its Replies switch, its Agents and Disconnect. Asserts the
// screen and the bodies the admin posted.
import { assert } from './meta-harness.mjs'
import { metaIds, sessionPages, sessionTeams } from './meta-fixtures.mjs'

const CONNECT = '/comms/accounts/connect'
const FACEBOOK = `/comms/accounts/${metaIds.facebook}`

const sameJson = (actual, expected, message) =>
  assert(JSON.stringify(actual) === JSON.stringify(expected),
    `${message}\n  expected ${JSON.stringify(expected)}\n  received ${JSON.stringify(actual)}`)

/** The header's primary action, which a narrow header may fold into More. */
// The header's own Add channel, or its More menu when the header folded it —
// scoped to the page, since a phone's tab bar has a More of its own.
const openAddChannel = async (page) => {
  const main = page.getByRole('main')
  const direct = main.getByRole('button', { name: 'Add channel' })
  const more = main.getByRole('button', { name: 'More' })
  await direct.or(more).first().waitFor()
  if (await direct.count() > 0) await direct.first().click()
  else {
    await more.click()
    await page.getByRole('menuitem', { name: 'Add channel' }).click()
  }
  const dialog = page.getByRole('dialog', { name: 'Add a channel' })
  await dialog.waitFor()
  return dialog
}

const listAndDialog = async (h) => {
  const { fixture, page } = h
  await h.goto('/comms/accounts')
  await page.getByText('facebook.com/harbourbooks').waitFor()
  for (const provider of ['email', 'facebook', 'instagram']) {
    assert(await page.locator(`aside [data-provider="${provider}"]`).count() > 0, `list has no ${provider} mark`)
  }
  assert(await page.getByRole('img', { name: 'Instagram' }).count() > 0, 'the Instagram mark is not named')
  await h.shot('channels', 'list')

  let dialog = await openAddChannel(page)
  await dialog.getByText('Messages to your Facebook Page and Instagram account.').waitFor()
  await h.shot('add-channel', 'configured')
  // Email asks who it is for first; Team then offers the team's existing mailboxes.
  await dialog.getByRole('button', { name: 'Add email address' }).click()
  // The dialog is titled Email from here on.
  const email = page.getByRole('dialog', { name: 'Email' })
  assert(await email.getByRole('radio', { name: /Personal/ }).isChecked(), 'email does not start on Personal')
  await h.shot('add-channel', 'mailbox-audience')
  await email.getByRole('radio', { name: /Team/ }).check()
  await email.getByRole('button', { name: /^Connect for (?!me)/ }).click()
  await email.getByRole('combobox', { name: 'Mailbox' }).waitFor()
  await h.shot('add-channel', 'mailbox-form')
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })

  fixture.meta.setStatus({ configured: false })
  await h.reload()
  dialog = await openAddChannel(page)
  await dialog.getByText("Facebook & Instagram isn't set up on this Nessie server yet.").waitFor()
  assert(await dialog.locator('[data-testid="add-channel-meta"]').count() === 0,
    'an unavailable Facebook & Instagram card still offers Connect')
  await h.shot('add-channel', 'not-configured')
  await page.keyboard.press('Escape')
  fixture.meta.setStatus({ configured: true })

  fixture.setMailboxesAvailable(false)
  await h.reload()
  dialog = await openAddChannel(page)
  const mailboxDoorway = dialog.getByRole('button', { name: 'Add email address' })
  await mailboxDoorway.click()
  await page.getByRole('dialog', { name: 'Email' }).getByRole('radio', { name: /Personal/ }).waitFor()
  await h.shot('add-channel', 'no-mailbox')
  await page.keyboard.press('Escape')
  fixture.setMailboxesAvailable(true)

  if (h.viewport !== 'desktop') return
  // A server that cannot send anyone to Facebook says so in the dialog,
  // whether Meta or its own public address is what is missing.
  for (const refusal of [
    { code: 'META_NOT_CONFIGURED', status: 503 },
    { code: 'PUBLIC_ORIGIN_NOT_CONFIGURED', status: 500 },
  ]) {
    await h.reload()
    fixture.meta.setStartRefusal(refusal)
    dialog = await openAddChannel(page)
    await dialog.locator('[data-testid="add-channel-meta"]').click()
    await dialog.getByText("Facebook & Instagram isn't set up on this Nessie server yet.").waitFor()
    await h.shot('add-channel', `start-refused-${refusal.status}`)
    await page.keyboard.press('Escape')
  }
  fixture.meta.setStartRefusal(null)
  await h.reload()
  // A browser leaves for Facebook with the address the start returned.
  dialog = await openAddChannel(page)
  await dialog.locator('[data-testid="add-channel-meta"]').click()
  await page.waitForURL('https://www.facebook.com/v26.0/dialog/oauth**')
  sameJson(h.posted('POST', '/api/v1/comms/meta/connect').at(-1), {}, 'the connect start body')
}

const connectForm = async (h) => {
  const { fixture, page } = h
  const meta = fixture.meta

  await h.goto(CONNECT)
  await page.getByText('This took too long, so we stopped for safety. Nothing was connected.').waitFor()
  await page.getByRole('button', { name: 'Start again' }).waitFor()
  await h.shot('connect', 'no-session')

  meta.setSession({ status: 'pending', pages: [], teams: sessionTeams.two })
  await h.goto(`${CONNECT}?session=${metaIds.session}`)
  await page.getByText('Finish signing in with Facebook, then come back here.').waitFor()
  await h.shot('connect', 'pending')
  // Facebook answers while the screen waits: the next read shows the form.
  // A draft from before the picker was removed may still name another team.
  // Restore account choices, but never let that old destination override auth.
  await page.evaluate(({ session, teamId }) => {
    localStorage.setItem(`draft:comms-meta-connect:${session}`, JSON.stringify({
      ticks: {}, teamId, repliesEnabled: true,
    }))
  }, { session: metaIds.session, teamId: metaIds.teamSales })
  meta.setSession({ status: 'authorized', pages: sessionPages.three, teams: [...sessionTeams.two].reverse() })
  await page.getByRole('checkbox', { name: 'Facebook messages' }).first().waitFor({ timeout: 8_000 })

  const connect = page.getByRole('button', { name: /^Connect \d+ channels?$/ })
  await connect.waitFor()
  assert(await connect.textContent() === 'Connect 3 channels', `three Pages: ${await connect.textContent()}`)
  await page.getByText('Already connected — reconnecting refreshes it').waitFor()
  await page.getByText('No Instagram account is linked to this Page').waitFor()
  await page.getByText('Already connected to another Nessie workspace').waitFor()
  await page.getByText("Facebook didn't grant permission to read messages").waitFor()
  assert(await page.getByRole('checkbox', { name: 'Instagram messages · @tidewater.press' }).isDisabled(),
    'an account without permission can be ticked')
  assert(await page.getByRole('combobox', { name: 'Team that answers' }).count() === 0, 'the authenticated team was asked for again')
  await h.shot('connect', 'form-three-pages')

  // A reload keeps the ticks: the choices are a draft.
  await page.getByRole('checkbox', { name: 'Instagram messages · @harbourbooks' }).uncheck()
  await page.waitForTimeout(400)
  await h.reload()
  await page.getByRole('checkbox', { name: 'Instagram messages · @harbourbooks' }).waitFor()
  assert(!await page.getByRole('checkbox', { name: 'Instagram messages · @harbourbooks' }).isChecked(),
    'the untick did not survive a reload')
  assert(await connect.textContent() === 'Connect 2 channels', 'the count does not follow the ticks')

  // ACCOUNT_CONNECTED_ELSEWHERE lands beside the account it names.
  meta.setCompleteRefusal({
    code: 'ACCOUNT_CONNECTED_ELSEWHERE', status: 409,
    details: { accounts: [{ pageId: '100200301', provider: 'facebook' }] },
  })
  await connect.click()
  await page.getByText('Already connected to another Nessie workspace').nth(1).waitFor()
  assert(!await page.getByRole('checkbox', { name: 'Facebook messages' }).nth(1).isChecked(),
    'the refused account stays ticked')
  assert(await connect.textContent() === 'Connect 1 channel', 'the refused account is still counted')
  await h.shot('connect', 'form-refused-elsewhere')

  // A refusal about the whole form lands above its buttons.
  meta.setCompleteRefusal({ code: 'TEAM_FORBIDDEN', status: 403 })
  await connect.click()
  await page.getByRole('alert').filter({ hasText: "You can't add channels to that team. Choose another team." }).waitFor()
  await h.shot('connect', 'form-team-refused')

  // The completion posts exactly the ticked accounts, the authenticated team and the switch.
  await h.reload()
  await page.getByRole('checkbox', { name: 'Facebook messages' }).first().waitFor()
  await page.getByRole('switch', { name: 'Send replies from Nessie' }).click()
  await connect.click()
  await page.waitForURL(`**${FACEBOOK}`)
  sameJson(h.posted('POST', `/api/v1/comms/meta/connect/${metaIds.session}/complete`).at(-1), {
    teamId: metaIds.teamSupport,
    selections: [
      { pageId: '100200300', facebook: true, instagram: false },
      { pageId: '100200301', facebook: true, instagram: false },
    ],
    repliesEnabled: false,
  }, 'the connect completion body')
  await page.getByText('Importing recent conversations').first().waitFor()
  await h.shot('channel', 'after-connect')

  // One Page, one team: the team is used silently.
  meta.setSession({ status: 'authorized', pages: sessionPages.one, teams: sessionTeams.one })
  await h.goto(`${CONNECT}?session=${metaIds.session}`)
  await page.getByRole('checkbox', { name: 'Instagram messages · @harbourbooks' }).waitFor()
  assert(await page.getByRole('combobox', { name: 'Team that answers' }).count() === 0, 'one team shows a select')
  await h.shot('connect', 'form-one-page')

  meta.setSession({ pages: sessionPages.noTask })
  await h.reload()
  await page.getByText('You need the Messaging task on this Page').waitFor()
  await h.shot('connect', 'form-missing-task')

  meta.setSession({ pages: sessionPages.one, teams: [sessionTeams.two[1]] })
  await h.reload()
  await page.getByText("You can't add channels to that team. Choose another team.").waitFor()
  assert(await page.getByRole('button', { name: /^Connect \d/ }).count() === 0, 'the absent active team fell back to another available team')
  await h.shot('connect', 'form-no-team')

  const endings = [
    ['denied', { status: 'failed', failureCode: 'denied' }, "Facebook didn't give Nessie permission, so nothing was connected.", 'Try again'],
    ['no-pages', { status: 'failed', failureCode: 'no_pages' }, "We couldn't find a Facebook Page you manage.", 'Try again'],
    ['provider-error', { status: 'failed', failureCode: 'provider_error' }, "Facebook couldn't be reached. Nothing was connected.", 'Try again'],
    ['expired', { status: 'expired', failureCode: null }, 'This took too long, so we stopped for safety.', 'Start again'],
  ]
  for (const [state, session, sentence, action] of endings) {
    meta.setSession({ ...session, pages: [], teams: sessionTeams.two })
    await h.reload()
    await page.getByText(sentence, { exact: false }).waitFor()
    await page.getByRole('button', { name: action }).waitFor()
    await h.shot('connect', state)
  }
  await h.goto(`${CONNECT}?session=00000000-0000-4000-8000-00000000dead`)
  await page.getByText("This sign-in isn't available. Nothing was connected.").waitFor()
  await h.shot('connect', 'not-found')

  // A finished attempt reopened later goes to the channel it made.
  meta.setSession({ status: 'completed', failureCode: null, pages: sessionPages.three })
  await h.goto(`${CONNECT}?session=${metaIds.session}`)
  await page.waitForURL(`**${FACEBOOK}`)
  meta.setSession({ status: 'authorized', pages: sessionPages.three, teams: sessionTeams.two })
}

export const walkChannels = async (h) => {
  await listAndDialog(h)
  await connectForm(h)
}

export const walkConnectForm = async (h, { suffixOnly = false } = {}) => {
  const { fixture, page } = h
  fixture.meta.setSession({ status: 'authorized', pages: sessionPages.three, teams: sessionTeams.two })
  await h.goto(`${CONNECT}?session=${metaIds.session}`)
  await page.getByRole('switch').waitFor()
  await h.shot('connect', 'form-three-pages')
  if (suffixOnly) return
}
