// A Facebook channel's page in each state, its Replies switch, its Agents
// section and Disconnect — the screen and the bodies posted.
import { walkCommentAgent } from './meta-channel-comments.mjs'
import { assert } from './meta-harness.mjs'
import { commentAgentRecord, metaIds, respondingAgentRecord } from './meta-fixtures.mjs'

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
  meta.setRespondingAgent(null)
  await h.goto(FACEBOOK)
  await pill(page).getByText('Connected').waitFor()
  await region(page, 'Incoming messages').getByText('Receiving messages').waitFor()
  await region(page, 'Incoming messages').getByText(/Last checked/).waitFor()
  await region(page, 'Replies').getByText("Meta allows a reply for 24 hours after a customer's last message.").waitFor()
  await region(page, 'People with access').getByText('Alex Example · Manager').waitFor()
  await region(page, 'Responding agent').getByText('No agent answers this channel yet.').waitFor()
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
  meta.setRespondingAgent(null)
  meta.setEndpoint(metaIds.facebook, healthy)
  await h.goto(FACEBOOK)
  const section = region(page, 'Responding agent')
  const chooser = section.getByTestId('choose-responding-agent')
  const agentRow = section.getByTestId('responding-agent')
  const agentPuts = () => h.posted('PUT', `/endpoints/${metaIds.facebook}/agent`)
  await section.getByText('No agent answers this channel yet.').waitFor()
  await section.getByText('One agent answers as Harbour Books. Anyone on the team can take a conversation over.').waitFor()
  assert(await chooser.getByRole('combobox', { name: 'Mode' }).inputValue() === 'suggest',
    'a new agent starts by suggesting')
  await h.shot('channel-agents', 'empty', { scrollTo: section })

  // Install: Juno replies automatically, with standing instructions.
  await chooser.getByRole('combobox', { name: 'Choose an agent' }).selectOption(metaIds.juno)
  await chooser.getByRole('combobox', { name: 'Mode' }).selectOption('automatic')
  await chooser.getByRole('textbox', { name: 'Instructions (optional)' }).fill('Odpovídej česky a stručně 🙂')
  await chooser.getByRole('button', { name: 'Save' }).click()
  await agentRow.getByRole('link', { name: 'Juno' }).waitFor()
  sameJson(agentPuts().at(-1),
    { agentId: metaIds.juno, mode: 'automatic', instructions: { general: 'Odpovídej česky a stručně 🙂' } },
    'installing posts the agent, the mode and the instructions')
  await agentRow.getByText("Replies automatically · Answers new messages on its own. It hands over when it can't help.").waitFor()
  await agentRow.getByText('Answering').waitFor()
  assert(await agentRow.getByRole('link', { name: 'Open trigger' }).getAttribute('href')
    === respondingAgentRecord({ agentId: metaIds.juno }).triggerPath, 'Open trigger opens the trigger\'s page')
  await section.getByRole('link', { name: 'Open agent activity' }).waitFor()
  assert(await section.getByRole('link', { name: 'Open agent activity' }).getAttribute('href') === `/channels/${metaIds.room}`,
    'the activity room link')
  await h.shot('channel-agents', 'live', { scrollTo: section })

  // Replace: Mira suggests instead; one agent answers.
  await chooser.getByRole('combobox', { name: 'Choose an agent' }).selectOption(metaIds.mira)
  await chooser.getByRole('combobox', { name: 'Mode' }).selectOption('suggest')
  await chooser.getByRole('textbox', { name: 'Instructions (optional)' }).fill('')
  await chooser.getByRole('button', { name: 'Save' }).click()
  await agentRow.getByRole('link', { name: 'Mira' }).waitFor()
  sameJson(agentPuts().at(-1), { agentId: metaIds.mira, mode: 'suggest', instructions: null },
    'replacing posts the new agent; no instructions clears them')
  await agentRow.getByText('Suggests replies for approval · Drafts a reply to every new message. A person approves each one.').waitFor()
  assert(await section.getByRole('link', { name: 'Juno' }).count() === 0, 'one responding agent, never two')
  await h.shot('channel-agents', 'replaced', { scrollTo: section })

  // Stop, then Turn back on with the same values.
  await agentRow.getByRole('button', { name: 'Stop' }).click()
  await agentRow.getByText('Stopped by a person').waitFor()
  sameJson(h.posted('DELETE', `/endpoints/${metaIds.facebook}/agent`).at(-1), { stop: true }, 'the stop body')
  await agentRow.getByRole('button', { name: 'Turn back on' }).waitFor()
  await h.shot('channel-agents', 'stopped-by-person', { scrollTo: section })
  await agentRow.getByRole('button', { name: 'Turn back on' }).click()
  await agentRow.getByText('Answering').waitFor()
  sameJson(agentPuts().at(-1), { agentId: metaIds.mira, mode: 'suggest', instructions: null },
    'turning it back on re-saves the same values')

  // The trigger stopped itself: its health sentence, and Turn back on.
  meta.setRespondingAgent(respondingAgentRecord({
    agentId: metaIds.juno, name: 'Juno', mode: 'automatic', state: 'stopped',
    healthReason: 'internal_event_authority_lost', healthDetail: 'The person who chose this agent no longer manages this channel.',
    installedBy: { userId: metaIds.user, authorized: false },
  }))
  await h.reload()
  await agentRow.getByText('Stopped: The person who set this up no longer manages what it listens to. '
    + 'Choose the agent again to turn it back on.').waitFor()
  await h.shot('channel-agents', 'trigger-stopped', { scrollTo: section })
  await agentRow.getByRole('button', { name: 'Turn back on' }).click()
  await agentRow.getByText('Answering').waitFor()
  sameJson(agentPuts().at(-1), { agentId: metaIds.juno, mode: 'automatic', instructions: null },
    'turning a stopped trigger back on')

  // Answering, but its installer no longer stands: said before the next wake stops it.
  meta.setRespondingAgent(respondingAgentRecord({
    agentId: metaIds.juno, name: 'Juno', mode: 'automatic', installedBy: { userId: metaIds.user, authorized: false },
  }))
  await h.reload()
  await agentRow.getByText(/the person who chose it no longer manages this channel/).waitFor()
  await h.shot('channel-agents', 'installer-lost', { scrollTo: section })

  // A second live agent refused by the database while the chooser was open.
  meta.setAgentRefusal({ code: 'RESPONDER_EXISTS', status: 409, details: { agentName: 'Juno' } })
  await chooser.getByRole('combobox', { name: 'Choose an agent' }).selectOption(metaIds.mira)
  await chooser.getByRole('button', { name: 'Save' }).click()
  await chooser.getByText('Juno already answers this channel. Stop it first.').waitFor()
  await h.shot('channel-agents', 'responder-exists', { scrollTo: section })

  meta.setCandidates([])
  meta.setRespondingAgent(null)
  await h.reload()
  await section.getByText('No other agents are available.').waitFor()
  meta.setCandidates([
    { agentId: metaIds.juno, name: 'Juno', visibility: 'team' },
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
  for (const gone of ['Replies', 'Responding agent', 'Public comments']) {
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
  await walkCommentAgent(h)
  await disconnect(h)
}

/** The healthy page with a responding agent and a comment agent, for the longer languages. */
export const shotChannelPage = async (h) => {
  const { fixture, page } = h
  fixture.meta.setEndpoint(metaIds.facebook, healthy)
  fixture.meta.setRespondingAgent(respondingAgentRecord({
    agentId: metaIds.juno, name: 'Juno', mode: 'suggest', state: 'stopped',
    healthReason: 'internal_event_authority_lost', healthDetail: 'The person who chose this agent no longer manages this channel.',
  }))
  fixture.meta.setCommentAgent(commentAgentRecord({ agentId: metaIds.mira, name: 'Mira', mode: 'suggest' }))
  await h.goto(FACEBOOK)
  await pill(page).waitFor()
  await page.locator(`[data-agent-id="${metaIds.juno}"]`).waitFor()
  await page.locator(`[data-agent-id="${metaIds.mira}"]`).waitFor()
  await h.shot('channel-facebook', 'healthy')
  // The agents sit below the inner scroller's fold: the comment agent with its kept-agent note.
  await h.shot('channel-comments', 'installed-suggest', {
    scrollTo: page.locator('section[aria-labelledby="comms-channel-comment-agent"]'),
  })
  fixture.meta.setCommentAgent(null)
}
