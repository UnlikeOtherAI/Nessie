import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { ApiClientError } from '@nessie/client-core'
import { MessageNotSentError } from '../src/components/features/channels/composer-delivery'
import {
  agentHomeComposerDraftKey,
  channelComposerDraftKey,
  isDefinitiveSendRefusal,
  reviveComposerDraft,
  settleComposerSendAttempt,
} from '../src/components/features/channels/composer-draft'

const pathOf = (relativePath: string): string => fileURLToPath(new URL(relativePath, import.meta.url))
const readSource = (relativePath: string): string => readFileSync(pathOf(relativePath), 'utf8')

const THREAD = '6d1f4a52-6a0b-4c55-9a58-7c9f0f2b3d11'
const attempt = { agentMentions: [], clientMessageId: 'first-message-key', extras: {} }

test('the agent home has a message box in place of a New conversation button', () => {
  const home = readSource('../src/components/features/agents/conversations/AgentSessionHome.tsx')
  assert.doesNotMatch(home, /newConversation/, 'no New conversation button on the home')
  assert.doesNotMatch(home, /<textarea|<input|contentEditable/, 'and no text box of its own')
  assert.match(home, /\{composer \? <div className="mt-6">\{composer\}<\/div> : null\}/)

  // The box is the surface's one composer, in one of two places.
  const surface = readSource('../src/components/features/channels/workspace/ChannelConversationSurface.tsx')
  assert.match(surface, /inline=\{homeShown && !phoneLayout\}/)
  assert.match(surface, /composer=\{phoneLayout \? null : surfaceComposer\}/)
  assert.match(surface, /\(sessionHome \? phoneLayout : canPostHere\)/)

  const box = readSource('../src/components/features/channels/workspace/ConversationSurfaceComposer.tsx')
  assert.match(box, /<ChannelComposer\s/)
  // In the middle of a page it stands open, so focus moves nothing under it.
  assert.match(box, /alwaysOpen=\{inline\}/)
  // What needs a conversation to exist first is not offered before one does.
  const conversationToolsPattern = new RegExp(
    "const conversationTools = !packageEditor && !home && !plain && me\\.context\\.standing !== 'guest'\\n",
  )
  assert.match(box, conversationToolsPattern)
  for (const tool of ['researchButton', 'onOpenExecutorRun', 'kelpieControl']) {
    assert.match(box, new RegExp(`${tool}=\\{conversationTools \\? `), `${tool} needs a conversation`)
  }
  assert.match(
    box,
    new RegExp(
      'executorLeaseIndicator=\\{home \\|\\| plain \\|\\| !conversationTools '
      + '\\? undefined : executorLauncher\\.leaseIndicator\\}',
    ),
  )
  // A touch screen is not focused: that would raise the keyboard over the page.
  assert.match(box, /if \(!homeChannelId \|\| coarsePointer\) return/)
})

test('a first message is the composer’s own draft, sent through the two existing doors', () => {
  const messageSurface = readSource('../src/components/features/channels/workspace/useChannelMessageSurface.ts')
  assert.match(messageSurface, /\.\.\.\(firstMessage \? \{ deliver: firstMessage\.deliver \} : \{\}\)/)
  assert.match(messageSurface, /draftKey: firstMessage\s+\? firstMessage\.draftKey : channelComposerDraftKey\(/)

  const hook = readSource('../src/components/features/channels/workspace/useAgentSessionHome.ts')
  // The bare start, then the thread's own message route: no second door.
  assert.match(hook, /await startConversation\(\{ agentId, channelId \}\)/)
  assert.match(hook, /await sendMessage\(\{ \.\.\.message, opening: \{ agentId, [^\n]+ \}, threadId \}\)/)
  // The opened conversation's header has its record, named by this message,
  // before the page opens — never the room's name while a read is in flight.
  const sends = readSource('../src/facades/messages/hooks.ts')
  assert.match(sends, /setQueryData<AgentConversationRecord>\(\s+threadKeys\.conversation\(input\.threadId\),/)
  assert.match(sends, /applyConversationTitle\(conversation, response\.conversationTitle\)/)
  // A conversation opened for an attempt is remembered before the message goes.
  assert.match(hook, /await known\.opened\?\.\(threadId\)\s+\}\s+try \{\s+await sendMessage/)
  // Each failure is said beside the box, so it is claimed from the app-wide toast.
  assert.equal(hook.match(/claimError\(cause\)/g)?.length, 2)
  // The conversation is opened by what `deliver` returns, once the draft is let go.
  assert.match(hook,
    /return \(\) => \{ if \(visit\.isOpen\(\)\) void navigate\(path, \{ state: focusComposerState\(\) \}\)/)

  const composer = readSource('../src/components/features/channels/useChannelComposer.ts')
  assert.match(composer, /attachments\.clearStaged\(\)[\s\S]*?clearDraft\(\)[\s\S]*?if \(delivered\) delivered\(\)/)
})

test('the home’s unsent first message has a draft of its own', () => {
  // Keyed by the DM like the General thread's draft, under a surface of its
  // own, so what is typed on the home never shows up in that thread's box.
  const draftKeys = readSource('../src/components/features/channels/composer-draft.ts')
  assert.match(draftKeys, /agentHomeComposerDraftKey[\s\S]*?draftKey\('agent-home', channelId\)/)
  assert.match(draftKeys, /channelComposerDraftKey[\s\S]*?draftKey\('composer', channelId\)/)
  assert.equal(agentHomeComposerDraftKey(null), null)
  assert.equal(channelComposerDraftKey(null), null)
})

test('a start that never reached a thread unlocks the draft; a lost answer keeps the attempt', () => {
  const draft = { attachments: [], sendAttempt: attempt, text: 'what I typed' }
  const notStarted = new MessageNotSentError('Could not start a conversation. Please try again.')
  assert.equal(isDefinitiveSendRefusal(notStarted), true)
  const unlocked = settleComposerSendAttempt(draft, attempt.clientMessageId, notStarted)
  assert.equal(unlocked.text, 'what I typed')
  assert.equal('sendAttempt' in unlocked, false)

  for (const error of [new TypeError('offline'), new ApiClientError('unavailable', 'INTERNAL_ERROR', 500)]) {
    assert.equal(settleComposerSendAttempt(draft, attempt.clientMessageId, error), draft)
  }
})

test('the conversation an attempt opened survives a reload, and only as a thread id', () => {
  const stored = { attachments: [], sendAttempt: { ...attempt, threadId: THREAD }, text: 'what I typed' }
  assert.equal(reviveComposerDraft(JSON.parse(JSON.stringify(stored)))?.sendAttempt?.threadId, THREAD)
  for (const threadId of ['not-a-thread', 7, null]) {
    const revived = reviveComposerDraft({ ...stored, sendAttempt: { ...attempt, threadId } })
    assert.equal(revived?.sendAttempt?.clientMessageId, attempt.clientMessageId)
    assert.equal(revived?.sendAttempt?.threadId, undefined)
  }
})

test('the home says one line in every language, and its switch waits for a conversation', () => {
  const home = readSource('../src/components/features/agents/conversations/AgentSessionHome.tsx')
  assert.match(home, /\{home\.holdsConversations \? \(/)
  assert.match(home, /t\('home\.description'\)/)

  const locales = readdirSync(pathOf('../src/i18n/locales'))
  assert.equal(locales.length, 7)
  for (const locale of locales) {
    const words = JSON.parse(readSource(`../src/i18n/locales/${locale}/agentConversations.json`)) as {
      home: Record<string, string>
    }
    const line = words.home.description
    assert.ok(line?.trim(), `${locale} has the line`)
    assert.doesNotMatch(line, /\{\{/u, `${locale}: the line takes no values`)
    assert.equal(line.split(/[.!?。]\s/u).length, 1, `${locale}: one sentence`)
    for (const cut of ['descriptionFirst', 'descriptionSidebar', 'descriptionTab']) {
      assert.equal(cut in words.home, false, `${locale}: ${cut} is gone`)
    }
  }
})
