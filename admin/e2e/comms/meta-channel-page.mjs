// A Facebook channel's page in each state, its Replies switch, its Agents
// section and Disconnect — the screen and the bodies posted.
import { assert } from './meta-harness.mjs'
import { metaIds } from './meta-fixtures.mjs'

const FACEBOOK = `/comms/accounts/${metaIds.facebook}`
const healthy = {
  status: 'active', repliesEnabled: true, canReply: true, canManageAgents: true, canDisconnect: true,
  syncHealthCode: 'healthy', health: 'healthy',
  connection: { status: 'active', lastVerifiedAt: '2026-09-28T10:25:00.000Z' },
}

const sameJson = (actual, expected, message) =>
  assert(JSON.stringify(actual) === JSON.stringify(expected),
    `${message}\n  expected ${JSON.stringify(expected)}\n  received ${JSON.stringify(actual)}`)

const pill = (page) => page.getByTestId('channel-state')
const region = (page, name) => page.getByRole('region', { name, exact: true })

const channelStates = async (h) => {
  const { fixture, page } = h
  const meta = fixture.meta
  meta.setEndpoint(metaIds.facebook, healthy)
  meta.setAgents([])
  await h.goto(FACEBOOK)
  await pill(page).getByText('Connected').waitFor()
  await region(page, 'Incoming messages').getByText('Receiving messages').waitFor()
  await region(page, 'Incoming messages').getByText(/Last checked/).waitFor()
  await region(page, 'Replies').getByText("Meta allows a reply for 24 hours after a customer's last message.").waitFor()
  // The person granted, not the same name offered in "Add a person".
  await region(page, 'Who can answer').getByRole('listitem').getByText('Alex Example').waitFor()
  assert(await region(page, 'Who can answer').getByRole('listitem').locator('[data-presence]').count() === 1,
    'the person who can answer wears no presence mark')
  await region(page, 'Agents').getByText('No agents answer this channel yet.').waitFor()
  await page.getByRole('button', { name: 'Disconnect channel' }).waitFor()
  await h.shot('channel-facebook', 'healthy')

  await region(page, 'Incoming messages').getByRole('button', { name: 'Import recent conversations' }).click()
  await region(page, 'Incoming messages').getByText('Importing recent conversations').waitFor()
  sameJson(h.posted('POST', `/endpoints/${metaIds.facebook}/sync`).at(-1), { history: false }, 'the import body')
  await h.shot('channel-facebook', 'catching-up')

  meta.setEndpoint(metaIds.facebook, {
    ...healthy, syncHealthCode: 'provider_needs_reauthorization', health: 'unavailable',
    connection: { status: 'needs_reauthorization', lastVerifiedAt: '2026-09-28T08:00:00.000Z' },
  })
  meta.setStatus({ humanAgentWindow: true })
  await h.reload()
  await pill(page).getByText('Needs reconnecting').waitFor()
  await page.getByText("Facebook stopped accepting Nessie's access to this account. New messages aren't arriving.").waitFor()
  await page.getByText('People on your team can reply for up to 7 days.', { exact: false }).waitFor()
  assert(await region(page, 'Replies').getByRole('switch').isDisabled(), 'the switch moves while reconnecting is needed')
  await region(page, 'Replies').getByText('Reconnect this channel before changing whether it sends replies.').waitFor()
  await h.shot('channel-facebook', 'needs-reconnecting')
  meta.setStatus({ humanAgentWindow: false })
  if (h.viewport === 'desktop') {
    await page.getByRole('button', { name: 'Reconnect' }).click()
    await page.waitForURL('https://www.facebook.com/**')
    await h.goto(FACEBOOK)
  }

  meta.setEndpoint(metaIds.facebook, { ...healthy, status: 'read_only', repliesEnabled: false, canReply: false })
  await h.reload()
  await pill(page).getByText('Read only').waitFor()
  const replies = region(page, 'Replies').getByRole('switch', { name: 'Send replies from Nessie' })
  assert(await replies.getAttribute('aria-checked') === 'false', 'read only shows replies on')
  await h.shot('channel-facebook', 'read-only')

  await replies.click()
  await pill(page).getByText('Connected').waitFor()
  sameJson(h.posted('POST', `/endpoints/${metaIds.facebook}/replies`).at(-1), { enabled: true }, 'replies on body')
  await replies.click()
  await pill(page).getByText('Read only').waitFor()
  sameJson(h.posted('POST', `/endpoints/${metaIds.facebook}/replies`).at(-1), { enabled: false }, 'replies off body')
  // A refused change moves the switch back and says so.
  meta.setRepliesRefusal({ code: 'INTERNAL', status: 500 })
  await replies.click()
  await region(page, 'Replies').getByText("Replies couldn't be turned on. Try again.").waitFor()
  assert(await replies.getAttribute('aria-checked') === 'false', 'a refused switch did not roll back')
  await h.shot('channel-facebook', 'replies-refused', { scrollTo: region(page, 'Replies') })
  meta.setRepliesRefusal({ code: 'ENDPOINT_DISCONNECTED', status: 409 })
  await replies.click()
  await region(page, 'Replies').getByText('This channel was disconnected. Reconnect it to send replies again.').waitFor()
  meta.setEndpoint(metaIds.facebook, healthy)

  // Facebook withdrew the access while the page still offered a retry.
  meta.setEndpoint(metaIds.facebook, {
    ...healthy, syncHealthCode: 'temporarily_unavailable', health: 'needs_attention',
    connection: { status: 'needs_reauthorization', lastVerifiedAt: '2026-09-28T08:00:00.000Z' },
  })
  await h.reload()
  await region(page, 'Incoming messages').getByRole('button', { name: 'Try again' }).click()
  await region(page, 'Incoming messages')
    .getByText('Reconnect this channel before importing its conversations.').waitFor()
  meta.setEndpoint(metaIds.facebook, healthy)
}

const agents = async (h) => {
  const { fixture, page } = h
  const meta = fixture.meta
  meta.setAgents([])
  meta.setEndpoint(metaIds.facebook, healthy)
  await h.goto(FACEBOOK)
  const section = region(page, 'Agents')
  await section.getByText('No agents answer this channel yet.').waitFor()
  await section.getByText('Agents answer as Harbour Books. Anyone on the team can take a conversation over.').waitFor()
  await h.shot('channel-agents', 'empty', { scrollTo: section })

  await section.getByRole('combobox', { name: 'Choose an agent' }).selectOption(metaIds.mira)
  await section.getByRole('button', { name: 'Add agent' }).click()
  await section.getByRole('link', { name: 'Mira' }).waitFor()
  sameJson(h.posted('PUT', `/agents/${metaIds.mira}`).at(-1), { mode: 'on_request' }, 'adding an agent posts its role')
  await section.getByText('Reads and drafts when somebody asks it. A person approves anything it sends.').first().waitFor()
  await section.getByRole('link', { name: 'Open agent activity' }).waitFor()
  assert(await section.getByRole('link', { name: 'Open agent activity' }).getAttribute('href') === `/channels/${metaIds.room}`,
    'the activity room link')
  await h.shot('channel-agents', 'on-request', { scrollTo: section })

  await section.getByRole('combobox', { name: 'Choose an agent' }).selectOption(metaIds.juno)
  await section.getByRole('combobox', { name: 'Role for the new agent' }).selectOption('draft')
  await section.getByRole('button', { name: 'Add agent' }).click()
  await section.getByRole('link', { name: 'Juno' }).waitFor()
  sameJson(h.posted('PUT', `/agents/${metaIds.juno}`).at(-1), { mode: 'draft' }, 'adding a drafting agent')
  await section.getByText('Drafts a reply to every new message. A person approves each one.').first().waitFor()
  await h.shot('channel-agents', 'draft', { scrollTo: section })

  await section.getByRole('combobox', { name: 'Role for Juno' }).selectOption('auto')
  await section.getByText("Answers new messages on its own. It hands over when it can't help.").waitFor()
  sameJson(h.posted('PUT', `/agents/${metaIds.juno}`).at(-1), { mode: 'auto' }, 'a role change posts the mode')
  await h.shot('channel-agents', 'auto', { scrollTo: section })

  meta.setAgentRefusal({ code: 'RESPONDER_EXISTS', status: 409, details: { agentName: 'Juno' } })
  await section.getByRole('combobox', { name: 'Role for Mira' }).selectOption('auto')
  await section.getByText('Juno already answers this channel. Change its role first.').waitFor()
  assert(await section.getByRole('combobox', { name: 'Role for Mira' }).inputValue() === 'on_request',
    'a refused role stays chosen')
  await h.shot('channel-agents', 'responder-exists', { scrollTo: section })

  meta.setAgents([
    { agentId: metaIds.juno, name: 'Juno', visibility: 'team', mode: 'auto', authorized: false },
    { agentId: metaIds.mira, name: 'Mira', visibility: 'team', mode: 'on_request', authorized: true },
  ])
  meta.setCandidates([])
  await h.reload()
  await section.getByText('Paused: the person who set this role no longer manages this channel.').waitFor()
  await section.getByText('No other agents are available.').waitFor()
  await h.shot('channel-agents', 'unauthorized', { scrollTo: section })
  await section.getByRole('button', { name: 'Turn back on' }).click()
  await section.getByText('Paused: the person who set this role').waitFor({ state: 'detached' })
  sameJson(h.posted('PUT', `/agents/${metaIds.juno}`).at(-1), { mode: 'auto' }, 'turning a role back on re-saves it')

  await section.locator(`[data-agent-id="${metaIds.mira}"]`).getByRole('button', { name: 'Remove' }).click()
  await section.getByRole('link', { name: 'Mira' }).waitFor({ state: 'detached' })
  sameJson(h.posted('DELETE', `/agents/${metaIds.mira}`).at(-1), { remove: true }, 'the remove body')
  meta.setCandidates([
    { agentId: metaIds.mira, name: 'Mira', visibility: 'team' },
    { agentId: metaIds.otto, name: 'Otto', visibility: 'team' },
  ])
}

const disconnect = async (h) => {
  const { fixture, page } = h
  fixture.meta.setEndpoint(metaIds.facebook, healthy)
  await h.goto(FACEBOOK)
  await page.getByRole('button', { name: 'Disconnect channel' }).click()
  const confirm = page.getByRole('dialog', { name: 'Disconnect Harbour Books?' })
  await confirm.getByText('Nessie stops receiving and sending messages for Harbour Books. Conversations already in the Inbox stay.').waitFor()
  await h.shot('channel-facebook', 'disconnect-confirm')
  await confirm.getByRole('button', { name: 'Disconnect channel' }).click()
  await pill(page).getByText('Disconnected').waitFor()
  sameJson(h.posted('POST', `/endpoints/${metaIds.facebook}/disconnect`).at(-1), { confirm: true }, 'the disconnect body')
  for (const gone of ['Replies', 'Agents']) {
    assert(await region(page, gone).count() === 0, `${gone} is still offered on a disconnected channel`)
  }
  assert(await page.getByRole('button', { name: 'Disconnect channel' }).count() === 0, 'Disconnect is still offered')
  await region(page, 'Incoming messages').getByRole('button', { name: 'Reconnect' }).waitFor()
  await h.shot('channel-facebook', 'disconnected')
  fixture.meta.setEndpoint(metaIds.facebook, healthy)
}

export const walkChannelPage = async (h) => {
  await channelStates(h)
  await agents(h)
  await disconnect(h)
}

/** The healthy page with one agent, for the longer languages. */
export const shotChannelPage = async (h) => {
  const { fixture, page } = h
  fixture.meta.setEndpoint(metaIds.facebook, healthy)
  fixture.meta.setAgents([{ agentId: metaIds.juno, name: 'Juno', visibility: 'team', mode: 'draft', authorized: false }])
  await h.goto(FACEBOOK)
  await pill(page).waitFor()
  await page.locator(`[data-agent-id="${metaIds.juno}"]`).waitFor()
  await h.shot('channel-facebook', 'healthy')
}
