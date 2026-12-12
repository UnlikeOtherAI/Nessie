import assert from 'node:assert/strict'
import test from 'node:test'
import { URL, fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { AgentCardPresenterSchema, BASIC_CATALOG_ID, CHAT_CATALOG_ID,
  readIntegrationUiCards } from '@nessie/schemas/chat-cards'
import { agentCardForm, cardPressBody, chooseCardAnswer, messageCardPresentation, messageCardTarget,
  requiresWebAgentCard, typeCardAnswer } from '../../modules/nessie-chat/android-ui/card-model'
import { cardButtonColors, cardTheme } from '../../modules/nessie-chat/android-ui/card-theme'

const channelId = '00000000-0000-4000-8000-000000000001'
const threadId = '00000000-0000-4000-8000-000000000002'
const rootMessageId = '00000000-0000-4000-8000-000000000003'
const messageId = '00000000-0000-4000-8000-000000000004'
const cardId = '00000000-0000-4000-8000-000000000005'
const message = { id: messageId, threadId, role: 'assistant' }

const action = { key: 'answer', label: 'Answer', style: 'primary', submits: true }
const card = AgentCardPresenterSchema.parse({
  cardId, messageId, threadId, agentId: channelId, agentName: 'Agent', title: 'Question', service: null,
  status: 'open', expiresAt: null, action: 'respond', waitingFor: [], resolution: null, browserLogin: null,
  blocks: [
    { type: 'input', key: 'show_extra', label: 'Show extra', input: 'checkbox', default: false },
    { type: 'input', key: 'extra', label: 'Extra', input: 'text', required: true,
      showWhen: { field: 'show_extra', equals: true } },
    { type: 'input', key: 'quantity', label: 'Quantity', input: 'number', required: true },
    { type: 'input', key: 'when', label: 'Date', input: 'date', required: true },
    { type: 'choice', key: 'constructor', label: 'Answer', mode: 'single',
      options: [{ value: 'one', label: 'One' }, { value: 'two', label: 'Two' }] },
    { type: 'secret', key: 'masked', label: 'Secret field', destinationLabel: 'Test destination' },
  ],
  actions: [action],
})

test('exact card handoff preserves reply identity and rejects invalid destination IDs', () => {
  assert.equal(messageCardTarget(channelId, message), `${channelId}/${threadId}/${messageId}/${messageId}`)
  assert.equal(messageCardTarget(channelId, { ...message, rootMessageId }),
    `${channelId}/${threadId}/${rootMessageId}/${messageId}`)
  assert.equal(messageCardTarget(channelId, { ...message, rootMessageId: 'bad/path' }), undefined)
})

test('card presentation stays tied to a visible message and its own chat graph', () => {
  const metadata = { agentCard: { cardId, schemaVersion: 1 }, uiCards: [{ kind: 'deep_research' }] }
  const chatSurface = { version: '1.0', createSurface: {
    surfaceId: 'message/' + messageId, catalogId: CHAT_CATALOG_ID,
    dataModel: { source: { messageId, threadId } },
    components: [
      { id: 'root', component: 'Column', '@catalogId': BASIC_CATALOG_ID, children: ['AgentCard', 'Approval'] },
      { id: 'AgentCard', component: 'AgentCard', source: { '@path': '/source' } },
      { id: 'Approval', component: 'Approval', source: { '@path': '/source' } },
    ],
  } }
  const projected = messageCardPresentation({ ...message, chatSurface, metadata })
  assert.equal(projected?.cardId, cardId)
  assert.equal(projected?.needsWeb, true)
  assert.equal(messageCardPresentation({ ...message, metadata })?.cardId, cardId)
  assert.equal(messageCardPresentation({ ...message, chatSurface, metadata: {} })?.cardId, undefined)
  assert.equal(messageCardPresentation({ ...message, chatSurface, metadata, id: rootMessageId })?.cardId, undefined)
  assert.equal(messageCardPresentation({ ...message, metadata, restricted: true }), undefined)
  assert.equal(messageCardPresentation({ ...message, metadata, requiresConfirmation: true })?.needsWeb, true)
  const creditRefusal = { orchestrationNotice: { kind: 'credits_exhausted' } }
  assert.equal(messageCardPresentation({ ...message, metadata: creditRefusal })?.needsWeb, true)
})

test('Basic results retain literal text and nested bindings alongside reviewed legacy actions', () => {
  const surface = { version: '1.0', createSurface: { catalogId: BASIC_CATALOG_ID, surfaceId: 'result',
    dataModel: { answer: '[source](https://example.com)' }, components: [
      { id: 'root', component: 'Card', child: 'row' },
      { id: 'row', component: 'Row', children: ['answer', 'separator'] },
      { id: 'answer', component: 'Text', text: { '@path': '/answer' }, variant: 'caption' },
      { id: 'separator', component: 'Divider', axis: 'vertical' },
    ] } }
  const malformed = { ...surface,
    createSurface: { ...surface.createSurface, surfaceId: 'missingValue', dataModel: {} } }
  const legacy = { kind: 'project_board', status: 'needs_setup', title: 'Project board', summary: 'Set up the project',
    fields: [{ label: 'Project', value: 'Example' }], actions: [
      { label: 'Open channel', href: `/channels/${channelId}` }, { label: 'Safe label', href: 'http://example.com' },
    ] }
  const [basic, reviewed, extra] = readIntegrationUiCards({ uiCards: [surface, malformed, legacy, surface] })
  assert.deepEqual(basic, surface)
  assert.ok(reviewed && 'actions' in reviewed)
  assert.deepEqual(reviewed.actions?.map(item => item.href), [`/channels/${channelId}`, undefined])
  assert.equal(extra, undefined)
})

test('agent card field validation keeps answers, conditional fields and masked values separate', () => {
  const choice = card.blocks.find(block => block.type === 'choice')
  assert.ok(choice?.type === 'choice')
  const initial = agentCardForm(card)
  const invalid = cardPressBody(card, card.actions[0], { ...initial,
    values: { ...initial.values, quantity: 'not a number', when: '2026-02-30' } })
  assert.deepEqual(invalid.missing, ['constructor', 'masked'])
  assert.deepEqual(invalid.invalid, ['quantity', 'when'])
  const selected = chooseCardAnswer(choice, initial, 'two')
  const form = typeCardAnswer(choice, { ...selected,
    values: { ...selected.values, quantity: '0', when: '2026-02-28', extra: 'hidden value' },
    secrets: { masked: 'test value' },
  }, ' Other ')
  assert.deepEqual(cardPressBody(card, card.actions[0], form).body, {
    actionKey: 'answer', values: { show_extra: false, quantity: 0, when: '2026-02-28' },
    ownAnswers: { constructor: 'Other' }, secrets: { masked: 'test value' },
  })
  const decimal = cardPressBody(card, card.actions[0], { ...form, values: { ...form.values, quantity: '1,5' } })
  assert.equal(decimal.body?.values?.quantity, 1.5)
  assert.equal(requiresWebAgentCard(card), false)
  assert.equal(requiresWebAgentCard({ ...card, actions: [{ ...card.actions[0], href: '/mail' }] }), true)
  assert.equal(requiresWebAgentCard({ ...card, clientsQuestion: true }), true)
})

test('built mobile schema entry points bundle for browsers without server modules', async () => {
  const { metafile } = await build({
    stdin: {
      contents: `export * from '@nessie/schemas/chat-cards'; export * from '@nessie/schemas/kelpie-host'`,
      resolveDir: fileURLToPath(new URL('../../', import.meta.url)),
    },
    bundle: true, platform: 'browser', write: false, logLevel: 'silent', metafile: true,
  })
  const inputs = Object.keys(metafile.inputs).map(path => path.replaceAll('\\', '/'))
  for (const module of ['chat-surface-wire', 'agent-card', 'integration-ui-card', 'kelpie-host']) {
    assert.ok(inputs.some(path => path.endsWith(`/schemas/dist/${module}.js`)), `missing built ${module}`)
  }
  for (const path of inputs) {
    assert.doesNotMatch(path, /\/schemas\/dist\/(?:index|chat-surface|integrations|jobs|kelpie)\.js$/u)
    assert.doesNotMatch(path, /kelpie-shared/u)
  }
})

test('custom day and night card colors follow the work surface and distinguish control states', () => {
  const light = {
    surface: '#faf3e2', text: '#2c2218', textMuted: '#604936', divider: '#79624f',
    controlSurface: '#f1e5d0', controlPressed: '#dfccb4', link: '#1b583f', danger: '#a62435', warning: '#855117',
    scrim: '#39251477', contentSelection: '#daebdc', contentAccent: '#176047', contentOnAccent: '#fafff9',
  }
  const dark = {
    surface: '#272b39', text: '#fdf0de', textMuted: '#ddd2ca', divider: '#707690',
    controlSurface: '#393b51', controlPressed: '#464967', link: '#d6bbfb', danger: '#ffaece', warning: '#f7c97d',
    scrim: '#0b0a157a', contentSelection: '#463654', contentAccent: '#c0a3f2', contentOnAccent: '#25133e',
  }
  for (const work of [light, dark]) {
    const palette = cardTheme({ list: '#00345a', ink: '#ffe0f2', accent: '#881369', onAccent: '#faeffc',
      selection: '#8ce7f4', ...work })
    assert.equal(palette.surface, work.surface)
    assert.equal(palette.text, work.text)
    assert.equal(palette.scrim, work.scrim)
    assert.equal(palette.warning, work.warning)
    const selected = cardButtonColors(palette, { selected: true })
    assert.equal(selected.backgroundColor, work.contentSelection)
    assert.equal(selected.pressedBackgroundColor, work.controlPressed)
    assert.equal(selected.borderColor, work.link)
    const primary = cardButtonColors(palette, { primary: true })
    assert.equal(primary.backgroundColor, work.contentAccent)
    assert.equal(primary.color, work.contentOnAccent)
    const disabled = cardButtonColors(palette, { primary: true, disabled: true })
    assert.equal(disabled.color, work.textMuted)
    assert.equal(disabled.pressedBackgroundColor, work.controlSurface)
    assert.equal(cardButtonColors(palette, { semantic: 'danger' }).color, work.danger)
  }
})

test('older card palettes retain their configured base colors and avoid navigation selection', () => {
  const palette = cardTheme({ list: '#151922', ink: '#edeaf7', muted: '#a1a0b8', accent: '#a69bef',
    onAccent: '#151922', selection: '#e7c8b5' })
  assert.equal(palette.surface, '#151922')
  assert.equal(palette.text, '#edeaf7')
  assert.equal(palette.textMuted, '#a1a0b8')
  assert.equal(palette.contentSelection, '#151922')
  const primary = cardButtonColors(palette, { primary: true })
  assert.equal(primary.backgroundColor, '#a69bef')
  assert.equal(primary.color, '#151922')
})
