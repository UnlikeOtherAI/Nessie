import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import i18n, { initializeLocalization } from '../src/i18n/i18n.js'

import {
  CONVERSATION_REF_SCHEMA_VERSION,
  readConversationRef,
  type AgentConversationRecord,
} from '@nessie/schemas'

import { conversationPath } from '../src/lib/conversation-path'
import {
  conversationDisplayTitle,
  conversationRoomEyebrow,
  conversationRoomLabel,
  formatConversationTime,
} from '../src/facades/agents/conversations/conversation-presentation'
import {
  conversationBodyLine,
  conversationStatus,
  conversationListCadence,
} from '../src/components/features/agents/conversations/conversation-status'
import {
  focusComposerState,
  readFocusComposerIntent,
} from '../src/facades/agents/conversations/conversation-intent'
import { unlistedStandingConversation } from '../src/facades/agents/conversations/standing-conversation'
import { applyConversationTitle } from '../src/facades/messages/hooks'
import {
  fullScreenSidePanelOpen,
  registerFullScreenSidePanel,
  sidePanelCoversScreen,
  SIDE_PANEL_FULL_SCREEN_MAX_WIDTH,
} from '../src/hooks/useSidePanelGeometry'

/**
 * The pure half of agent conversations
 * (docs/plans/2026-09-08-agent-conversations.md).
 *
 * Everything a card or a list row says about a conversation is decided from
 * the record alone — never composed from what was said in it, never inferred.
 * These are the functions that make that checkable rather than asserted.
 */

const uuid = (tail: string): string => `00000000-0000-4000-8000-00000000${tail}`

await initializeLocalization()
// The English status and calendar assertions below use British English on every worker.
await i18n.changeLanguage('en-GB')
const localeI18n = i18n.cloneInstance({ lng: 'cs' })
await localeI18n.changeLanguage('cs')

it('localises visible-message counts with Czech plural forms', () => {
  assert.equal(localeI18n.t('messages.visibleCount', { ns: 'agents', count: 1 }),
    'Na této stránce je viditelná 1 zpráva')
  assert.equal(localeI18n.t('messages.visibleCount', { ns: 'agents', count: 2 }),
    'Na této stránce jsou viditelné 2 zprávy')
  assert.equal(localeI18n.t('messages.visibleCount', { ns: 'agents', count: 5 }),
    'Na této stránce je viditelných 5 zpráv')
})

const record = (overrides: Partial<AgentConversationRecord> = {}): AgentConversationRecord => ({
  activeRun: null,
  agentId: uuid('0002'),
  channel: {
    id: uuid('0003'),
    label: 'design',
    projectName: 'Website',
    systemChannelType: null,
    type: 'standard',
  },
  createdAt: '2026-09-01T10:00:00.000Z',
  id: uuid('0001'),
  isGeneral: false,
  lastActivityAt: '2026-09-08T10:00:00.000Z',
  lastMessagePreview: 'Have a look at the pricing page',
  lastRunOutcome: null,
  startedByUserId: null,
  title: 'Pricing page copy',
  titleIsDefault: false, source: null,
  unreadCount: 0,
  ...overrides,
} as AgentConversationRecord)

const run = (
  status: 'pending' | 'running' | 'waiting_approval' | 'waiting_input',
  progressLine: string | null = null,
): AgentConversationRecord['activeRun'] => ({
  id: uuid('0009'),
  progressLine,
  startedAt: '2026-09-08T09:59:00.000Z',
  status,
}) as AgentConversationRecord['activeRun']

describe('conversation status', () => {
  it('maps every run status the record can state', () => {
    assert.deepEqual(conversationStatus(record({ activeRun: run('running') })), {
      dot: 'success',
      label: 'Running',
      tone: 'success',
    })
    assert.deepEqual(conversationStatus(record({ activeRun: run('pending') })), {
      dot: 'muted',
      label: 'Queued',
      tone: 'muted',
    })
    assert.equal(
      conversationStatus(record({ activeRun: run('waiting_approval') })).label,
      'Waiting for approval',
    )
    assert.equal(conversationStatus(record({ activeRun: run('waiting_approval') })).tone, 'warning')
    assert.equal(
      conversationStatus(record({ activeRun: run('waiting_input') })).label,
      'Needs a reply',
    )
    assert.equal(conversationStatus(record({ activeRun: run('waiting_input') })).tone, 'warning')
  })

  it('says how the last run ended once the live one is gone', () => {
    assert.equal(conversationStatus(record({ lastRunOutcome: 'completed' })).label, 'Done')
    assert.equal(conversationStatus(record({ lastRunOutcome: 'failed' })).label, 'Failed')
    assert.equal(conversationStatus(record({ lastRunOutcome: 'failed' })).tone, 'danger')
    assert.equal(conversationStatus(record({ lastRunOutcome: 'cancelled' })).label, 'Cancelled')
    // A conversation opened empty from the rail: the ordinary state, not an error.
    assert.equal(conversationStatus(record()).label, 'Not started')
  })

  it('an active run outranks the outcome of the last one', () => {
    // Otherwise a second run in a conversation that already failed once would
    // read "Failed" while it is visibly running.
    const restarted = record({ activeRun: run('running'), lastRunOutcome: 'failed' })
    assert.equal(conversationStatus(restarted).label, 'Running')
  })

  it('shows what it is doing now while it runs, and what was said otherwise', () => {
    assert.equal(
      conversationBodyLine(record({ activeRun: run('running', 'Reading the pricing page') })),
      'Reading the pricing page',
    )
    // A run with nothing written yet falls through to the newest message
    // rather than showing an empty line.
    assert.equal(
      conversationBodyLine(record({ activeRun: run('running') })),
      'Have a look at the pricing page',
    )
    assert.equal(conversationBodyLine(record()), 'Have a look at the pricing page')
    assert.equal(
      conversationBodyLine(record({ activeRun: null, lastMessagePreview: null })),
      'Nothing said yet',
    )
    // The list says the empty case in its own words; the precedence is shared.
    assert.equal(
      conversationBodyLine(record({ lastMessagePreview: null }), 'No messages yet'),
      'No messages yet',
    )
  })
})

describe('conversation presentation', () => {
  it('names the room the way the reader already does', () => {
    assert.equal(conversationRoomLabel(record().channel), '#design')
    assert.equal(
      conversationRoomLabel(record({
        channel: { ...record().channel, label: 'Ada Lovelace', projectName: null, type: 'dm' },
      }).channel),
      'Ada Lovelace',
    )
    assert.equal(
      conversationRoomLabel(record({
        channel: {
          ...record().channel,
          label: 'pa:org:user',
          projectName: null,
          systemChannelType: 'personal_assistant',
          type: 'dm',
        },
      }).channel),
      'Personal Assistant',
    )
  })

  it('the eyebrow adds the project, and a DM has none to add', () => {
    assert.equal(conversationRoomEyebrow(record().channel), '#design · Website')
    assert.equal(
      conversationRoomEyebrow(record({
        channel: { ...record().channel, projectName: null },
      }).channel),
      '#design',
    )
  })

  it('reads an age the way an inbox does: now, minutes, hours, weekday, date', () => {
    const now = Date.parse('2026-09-08T12:00:00.000Z')
    const at = (iso: string) => formatConversationTime(iso, now)
    assert.equal(at('2026-09-08T11:59:30.000Z'), 'now')
    assert.equal(at('2026-09-08T11:56:00.000Z'), '4m')
    assert.equal(at('2026-09-08T10:00:00.000Z'), '2h')
    // Inside the last week: the weekday, in the reader's own local calendar.
    const within = new Date('2026-09-02T12:00:00.000Z')
    assert.equal(
      at('2026-09-02T12:00:00.000Z'),
      ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][within.getDay()],
    )
    // Exactly a week old is already a date: the weekday would be this weekday,
    // which reads as today.
    assert.equal(
      at('2026-09-01T12:00:00.000Z'),
      new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' })
        .format(new Date('2026-09-01T12:00:00.000Z')),
    )
    const older = new Date('2026-08-03T12:00:00.000Z')
    assert.equal(
      at('2026-08-03T12:00:00.000Z'),
      new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(older),
    )
  })

  it('never fabricates an age', () => {
    assert.equal(formatConversationTime(null), null)
    assert.equal(formatConversationTime(undefined), null)
    assert.equal(formatConversationTime('not a date'), null)
    // A timestamp ahead of this clock is "now", never a negative age.
    const now = Date.parse('2026-09-08T12:00:00.000Z')
    assert.equal(formatConversationTime('2026-09-08T12:00:30.000Z', now), 'now')
  })
})

describe('the conversation doorway', () => {
  it('one spelling of the route, for the list, the panel and the card', () => {
    assert.equal(
      conversationPath(record()),
      `/channels/${uuid('0003')}/threads/${uuid('0001')}`,
    )
  })

  it('renders nothing at all for metadata that is not a doorway', () => {
    // The card is dispatched from every message in the feed, so anything that
    // is not exactly this shape must read as "no card" rather than throw.
    assert.equal(readConversationRef(undefined), null)
    assert.equal(readConversationRef(null), null)
    assert.equal(readConversationRef({}), null)
    assert.equal(readConversationRef({ conversationRef: 'nonsense' }), null)
    assert.equal(readConversationRef({ conversationRef: { threadId: uuid('0001') } }), null)
    assert.equal(
      readConversationRef({
        conversationRef: {
          agentId: uuid('0002'),
          channelId: uuid('0003'),
          schemaVersion: 99,
          threadId: uuid('0001'),
        },
      }),
      null,
    )
  })

  it('reads a server-written doorway', () => {
    const doorway = readConversationRef({
      conversationRef: {
        agentId: uuid('0002'),
        channelId: uuid('0003'),
        schemaVersion: CONVERSATION_REF_SCHEMA_VERSION,
        threadId: uuid('0001'),
      },
    })
    assert.equal(doorway?.threadId, uuid('0001'))
    assert.equal(doorway?.channelId, uuid('0003'))
  })
})

describe('arriving in a new conversation', () => {
  it('the composer intent is written and read through one pair', () => {
    assert.equal(readFocusComposerIntent(focusComposerState()), true)
    assert.equal(readFocusComposerIntent(null), false)
    assert.equal(readFocusComposerIntent(undefined), false)
    assert.equal(readFocusComposerIntent({ focusComposer: 'yes' }), false)
    assert.equal(readFocusComposerIntent([{ focusComposer: true }]), false)
    // An ordinary navigation entry's state — a compose return address — is not
    // an instruction to steal the caret.
    assert.equal(readFocusComposerIntent({ returnTo: '/channels/x' }), false)
  })
})

describe('the name a send gives a conversation', () => {
  it('lands on the record the header is already rendering', () => {
    const cached = record({ title: 'New conversation', titleIsDefault: true })
    const updated = applyConversationTitle(cached, 'Alpha question one')
    assert.equal(updated?.title, 'Alpha question one')
    assert.equal(updated?.titleIsDefault, false)
    // Everything else is the record that was there: the 201 reports a title,
    // not a conversation, so nothing else may be invented from it.
    assert.deepEqual({ ...updated, title: cached.title, titleIsDefault: cached.titleIsDefault }, cached)
  })

  it('leaves an absent cache absent', () => {
    // Writing a record built from a title alone would put a conversation with
    // no agent, no room and no timestamps under the key the header reads.
    assert.equal(applyConversationTitle(undefined, 'Alpha question one'), undefined)
  })

  it('changes nothing when the send named nothing', () => {
    // Every send but the first reports no title, and a rename that agrees with
    // what is cached must not hand React a new object to re-render for.
    const cached = record({ title: 'Pricing page copy' })
    assert.equal(applyConversationTitle(cached, undefined), cached)
    assert.equal(applyConversationTitle(cached, ''), cached)
    assert.equal(applyConversationTitle(cached, 'Pricing page copy'), cached)
    assert.equal(applyConversationTitle(undefined, undefined), undefined)
  })

  it('marks a matching first-message title as authored', () => {
    const cached = record({ title: 'New conversation', titleIsDefault: true })
    const updated = applyConversationTitle(cached, 'New conversation')
    assert.equal(updated?.title, cached.title)
    assert.equal(updated?.titleIsDefault, false)
  })

  it('stores a typed name over a title taken from the source', () => {
    const cached = record({ title: 'Scheduled updates', titleIsDefault: false, titleFrom: 'sourceLabel',
      source: { kind: 'schedule' } })
    const updated = applyConversationTitle(cached, 'Scheduled updates')
    assert.equal(updated?.titleFrom, undefined, 'the same words, now stored')
    assert.equal(updated?.title, 'Scheduled updates')
  })

  it('translates a source label by its kind and draws a project name as sent', async () => {
    const original = i18n.language
    try {
      await i18n.changeLanguage('cs')
      const label = record({ title: 'Scheduled updates', titleIsDefault: false, titleFrom: 'sourceLabel',
        source: { kind: 'schedule' } })
      assert.equal(conversationDisplayTitle(label), 'Plánované zprávy', 'translated by source.kind, never the default')
      const project = record({ title: 'Launch', titleIsDefault: false, titleFrom: 'projectName',
        source: { kind: 'project' } })
      assert.equal(conversationDisplayTitle(project), 'Launch')
    } finally {
      await i18n.changeLanguage(original)
    }
  })

  it('keeps an authored title identical to the default and translates only the generated one', async () => {
    const original = i18n.language
    try {
      await i18n.changeLanguage('es')
      assert.equal(conversationDisplayTitle(record({ title: 'New conversation', titleIsDefault: true })),
        'Nueva conversación')
      assert.equal(conversationDisplayTitle(record({ title: 'New conversation', titleIsDefault: false })),
        'New conversation')
    } finally {
      await i18n.changeLanguage(original)
    }
  })
})

describe('the empty conversation the reader is standing in', () => {
  // The server lists a conversation once something has been said in it, so
  // the one "New conversation" just opened is shown only here, to the reader
  // standing in it, and goes when they leave.
  const opened = record({ id: uuid('0010'), lastActivityAt: null, lastMessagePreview: null })
  const standing = (overrides: Partial<Parameters<typeof unlistedStandingConversation>[0]> = {}) =>
    unlistedStandingConversation({
      activeThreadId: opened.id,
      agentId: opened.agentId,
      listed: [record()],
      record: opened,
      roomId: opened.channel.id,
      ...overrides,
    })

  it('heads the list while the reader is in it', () => {
    assert.equal(standing(), opened)
    // The agent's list across every room shows it too.
    assert.equal(standing({ roomId: null }), opened)
  })

  it('is gone once the reader stands anywhere else', () => {
    assert.equal(standing({ activeThreadId: null }), null)
    assert.equal(standing({ activeThreadId: uuid('0011') }), null)
    // A record kept from the previous screen is not the one on screen.
    assert.equal(standing({ record: record({ id: uuid('0012'), lastActivityAt: null }) }), null)
  })

  it('never doubles a row the server already lists', () => {
    assert.equal(standing({ listed: [opened] }), null)
    // Once something is said in it, the server lists it and this steps aside.
    assert.equal(standing({ record: { ...opened, lastActivityAt: '2026-09-28T10:00:00.000Z' } }), null)
  })

  it('belongs only to its own agent, its own room and no one else\u2019s thread', () => {
    assert.equal(standing({ agentId: uuid('0099') }), null)
    assert.equal(standing({ roomId: uuid('0098') }), null)
    assert.equal(standing({ record: { ...opened, isGeneral: true } }), null)
    assert.equal(standing({ record: { ...opened, ticket: { taskId: uuid('0097') } } as AgentConversationRecord }), null)
  })

  // Ongoing pages, so a conversation a source reports into may have spoken
  // and still sit past the page loaded while the reader stands in it.
  describe('when it is one a source reports into', () => {
    const spoken = { ...opened, lastActivityAt: '2026-09-28T10:00:00.000Z', source: { kind: 'schedule' as const } }

    it('stays on screen past the loaded page of Ongoing', () => {
      assert.equal(standing({ admitBound: true, record: spoken }), spoken)
    })

    it('steps aside once its own page arrives', () => {
      assert.equal(standing({ admitBound: true, listed: [record(), spoken], record: spoken }), null)
    })

    it('admits nothing else that has spoken, and nothing where bound records are not admitted', () => {
      assert.equal(standing({ admitBound: true, record: { ...spoken, source: null } }), null)
      assert.equal(standing({ record: spoken }), null)
      assert.equal(standing({ admitBound: true, record: { ...spoken, isGeneral: true } }), null)
    })
  })
})

describe('a side panel that covers the shell', () => {
  it('knows the width at which it stops being a panel', () => {
    assert.equal(sidePanelCoversScreen(768), true)
    assert.equal(sidePanelCoversScreen(899), true)
    assert.equal(sidePanelCoversScreen(SIDE_PANEL_FULL_SCREEN_MAX_WIDTH), false)
    assert.equal(sidePanelCoversScreen(1280), false)
    assert.equal(sidePanelCoversScreen(Number.NaN), false)
  })

  it('is uncovered only when the last panel has gone', () => {
    // Two can be mounted at once — a reply thread under an agent's screen —
    // and the first to close must not hand the shell chrome back over the one
    // still on screen.
    assert.equal(fullScreenSidePanelOpen(), false)
    const first = registerFullScreenSidePanel()
    const second = registerFullScreenSidePanel()
    assert.equal(fullScreenSidePanelOpen(), true)
    first()
    assert.equal(fullScreenSidePanelOpen(), true)
    second()
    assert.equal(fullScreenSidePanelOpen(), false)
    // A remount releases the outgoing registration after the replacement has
    // registered; releasing twice must not take the replacement down with it.
    second()
    assert.equal(fullScreenSidePanelOpen(), false)
  })
})

it('a conversation list watches closely only while a row is running', () => {
  const idle = [{ activeRun: null }, { activeRun: null }]
  const busy = [{ activeRun: null }, { activeRun: { id: 'r' } }]
  assert.equal(conversationListCadence({ conversations: idle, railPollMs: 20, watchingPollMs: 5 }), 20)
  assert.equal(conversationListCadence({ conversations: busy, railPollMs: 20, watchingPollMs: 5 }), 5)
  assert.equal(conversationListCadence({ conversations: [], railPollMs: 20, watchingPollMs: 5 }), 20)
})
