// A Facebook channel's comment agent on its page: nobody yet, adding one,
// answering in either mode, stopped and turned back on, refused while another
// answers, stopped by its health, and a connection without the comment
// permissions offering the reconnect instead — the screen and the bodies posted.
import { assert } from './meta-harness.mjs'
import { commentAgentRecord, metaIds } from './meta-fixtures.mjs'

const FACEBOOK = `/comms/accounts/${metaIds.facebook}`
const healthy = {
  status: 'active', repliesEnabled: true, canReply: true, canManageAgents: true, canDisconnect: true,
  syncHealthCode: 'healthy', health: 'healthy', commentsAllowed: true,
  connection: { status: 'active', lastVerifiedAt: '2026-09-28T10:25:00.000Z' },
}
const INSTRUCTIONS = 'Answer in the language of the comment. Never post an order number in public.'

const sameJson = (actual, expected, message) =>
  assert(JSON.stringify(actual) === JSON.stringify(expected),
    `${message}\n  expected ${JSON.stringify(expected)}\n  received ${JSON.stringify(actual)}`)

export const walkCommentAgent = async (h) => {
  const { fixture, page } = h
  const meta = fixture.meta
  meta.setEndpoint(metaIds.facebook, healthy)
  meta.setRespondingAgent(null)
  meta.setCommentAgent(null)
  await h.goto(FACEBOOK)
  const section = page.getByRole('region', { name: 'Public comments', exact: true })
  const chooser = section.getByTestId('choose-comment-agent')
  const row = section.getByTestId('comment-agent')
  const agentSelect = chooser.getByRole('combobox', { name: 'Choose an agent' })
  const modeSelect = chooser.getByRole('combobox', { name: 'Mode' })
  const puts = () => h.posted('PUT', `/endpoints/${metaIds.facebook}/comment-agent`)

  // Nobody answers the comments yet.
  await section.getByText('No agent answers public comments here yet.').waitFor()
  await section.getByText("One agent answers new public comments on this channel's posts.", { exact: false }).waitFor()
  assert(await modeSelect.inputValue() === 'suggest', 'a comment agent starts by suggesting')
  assert(!await agentSelect.isDisabled(), 'anyone may be chosen while nobody answers')
  await h.shot('channel-comments', 'none', { scrollTo: section })

  // Add one: Juno suggests, with standing instructions.
  await agentSelect.selectOption(metaIds.juno)
  await chooser.getByRole('textbox', { name: 'Instructions (optional)' }).fill(INSTRUCTIONS)
  await h.shot('channel-comments', 'add', { scrollTo: section })
  await chooser.getByRole('button', { name: 'Save' }).click()
  await row.getByRole('link', { name: 'Juno' }).waitFor()
  sameJson(puts().at(-1), { agentId: metaIds.juno, mode: 'suggest', instructions: { general: INSTRUCTIONS } },
    'adding posts the agent, the mode and the instructions')
  await row.getByText('Suggests public replies for approval · Drafts a reply to every new comment.', { exact: false }).waitFor()
  await row.getByText('Answering').waitFor()
  assert(await row.getByRole('link', { name: 'Open trigger' }).getAttribute('href')
    === commentAgentRecord({ agentId: metaIds.juno }).triggerPath, 'Open trigger opens the comment trigger\'s page')
  assert(await agentSelect.isDisabled(), 'the answering agent is kept until it is stopped')
  await chooser.getByText('To choose another agent, stop Juno first.').waitFor()
  await h.shot('channel-comments', 'installed-suggest', { scrollTo: section })

  // Its mode changes in place: the same agent, the instructions kept.
  await modeSelect.selectOption('automatic')
  await chooser.getByRole('button', { name: 'Save' }).click()
  await row.getByText('Replies publicly on its own · ', { exact: false }).waitFor()
  sameJson(puts().at(-1), { agentId: metaIds.juno, mode: 'automatic', instructions: { general: INSTRUCTIONS } },
    'changing the mode re-saves the same agent')
  await h.shot('channel-comments', 'installed-automatic', { scrollTo: section })

  // Stop: stopped by a person, Turn back on, and another may be chosen.
  await row.getByRole('button', { name: 'Stop' }).click()
  await row.getByText('Stopped by a person').waitFor()
  sameJson(h.posted('DELETE', `/endpoints/${metaIds.facebook}/comment-agent`).at(-1), { stop: true }, 'the stop body')
  await row.getByRole('button', { name: 'Turn back on' }).waitFor()
  assert(!await agentSelect.isDisabled(), 'a stopped agent frees the chooser')
  await chooser.locator(`option[value="${metaIds.mira}"]`).waitFor({ state: 'attached' })
  await h.shot('channel-comments', 'stopped', { scrollTo: section })
  await row.getByRole('button', { name: 'Turn back on' }).click()
  await row.getByText('Answering').waitFor()
  sameJson(puts().at(-1), { agentId: metaIds.juno, mode: 'automatic', instructions: { general: INSTRUCTIONS } },
    'turning it back on re-saves the same values')

  // Another agent while one answers is refused in words (someone added Mira meanwhile).
  await row.getByRole('button', { name: 'Stop' }).click()
  await row.getByText('Stopped by a person').waitFor()
  meta.setCommentAgentRefusal({ code: 'RESPONDER_EXISTS', status: 409, details: { agentName: 'Mira' } })
  await agentSelect.selectOption(metaIds.otto)
  await chooser.getByRole('button', { name: 'Save' }).click()
  await chooser.getByText("Mira already answers this channel's comments. Stop it first.").waitFor()
  await h.shot('channel-comments', 'responder-exists', { scrollTo: section })

  // The trigger stopped itself: its health sentence, and Turn back on.
  meta.setCommentAgent(commentAgentRecord({
    agentId: metaIds.juno, name: 'Juno', mode: 'automatic', state: 'stopped',
    healthReason: 'internal_event_authority_lost', healthDetail: 'The person who chose this agent no longer manages this channel.',
    installedBy: { userId: metaIds.user, authorized: false },
  }))
  await h.reload()
  await row.getByText('Stopped: The person who set this up no longer manages what it listens to.', { exact: false }).waitFor()
  await h.shot('channel-comments', 'trigger-stopped', { scrollTo: section })

  // Connected without the comment permissions: the reconnect instead of the chooser.
  meta.setCommentAgent(null)
  meta.setEndpoint(metaIds.facebook, { ...healthy, commentsAllowed: false })
  await h.reload()
  const needs = section.getByTestId('comment-agent-needs-permissions')
  await needs.getByText('Answering comments needs permissions this channel was connected without.', { exact: false }).waitFor()
  assert(await chooser.count() === 0, 'no chooser for comments that could only be refused')
  await h.shot('channel-comments', 'needs-reconnect', { scrollTo: section })
  if (h.viewport === 'desktop') {
    await needs.getByRole('button', { name: 'Reconnect to allow comments' }).click()
    await page.waitForURL('https://www.facebook.com/**')
    await h.goto(FACEBOOK)
  }
  // With the whole channel needing reconnecting, its notice above offers it once.
  meta.setEndpoint(metaIds.facebook, {
    ...healthy, commentsAllowed: false, syncHealthCode: 'provider_needs_reauthorization', health: 'unavailable',
    connection: { status: 'needs_reauthorization', lastVerifiedAt: '2026-09-28T08:00:00.000Z' },
  })
  await h.reload()
  await needs.waitFor()
  assert(await needs.getByRole('button').count() === 0, 'the page offers reconnecting once')
  assert(await page.getByRole('button', { name: 'Reconnect', exact: true }).count() === 1, 'the notice\'s Reconnect')

  meta.setEndpoint(metaIds.facebook, healthy)
  meta.setCommentAgent(null)
}
